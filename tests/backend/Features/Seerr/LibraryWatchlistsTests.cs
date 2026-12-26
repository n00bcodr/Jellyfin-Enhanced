using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Seerr.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Moq;

namespace JE.Tests.Features.Seerr;

/// <summary>
/// The watchlist tasks know what everybody has on their watchlist without asking Jellyfin about every title for every person:
/// 8,000 reads of the database for 326 people and 12,000 titles.
/// </summary>
public class LibraryWatchlistsTests
{
    private static User Person(string name) => new(name, "default", "default") { Id = Guid.NewGuid() };

    [Fact]
    public void OnlyWhatSomebodyPerhapsLikesIsAskedAbout()
    {
        var films = Enumerable.Range(1, 1200).Select(n => new Movie { Id = Guid.NewGuid(), Name = "Film " + n, ProviderIds = new() { ["Tmdb"] = n.ToString() } }).ToArray();
        var library = new Mock<ILibraryManager>();
        library.Holds(films);
        var (fan, critic, guest) = (Person("fan"), Person("critic"), Person("guest"));
        UserData State(User user, int film, double? rating, bool? likes, string key = "tmdb") => new() { Item = null!, ItemId = films[film].Id, User = null!, UserId = user.Id, CustomDataKey = key, Rating = rating, Likes = likes, Played = true };
        var database = new UserTable(fan, critic, guest).States(
            State(fan, 0, 10, true),
            State(fan, 1100, 7, null), // rated by an app: Jellyfin counts this as liked too
            State(fan, 5, null, true, "a key of before"), State(fan, 5, 1, false), // the later one counts
            State(critic, 7, 2, false), State(critic, 8, null, null));

        var asked = new List<(Guid User, int Titles)>();
        var states = new Mock<IUserDataManager>(MockBehavior.Strict);
        states.Setup(s => s.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> titles, User user) =>
        {
            asked.Add((user.Id, titles.Count));
            return titles.ToDictionary(title => title.Id, title => new UserItemData { Key = "k", Rating = title.Id == films[5].Id ? 1 : 8 });
        });

        var read = LibraryWatchlists.Read(library.Object, states.Object, database, [fan, critic, guest], (_, ex) => throw ex, CancellationToken.None);

        Assert.Equal(1200, read.Titles.Count);
        Assert.Equal([1, 1101], read.Of(fan)!.Select(title => title.TmdbId));
        // Known to have nothing, which is not the same as unknown: for that Of says null.
        Assert.Empty(read.Of(critic)!);
        Assert.Empty(read.Of(guest)!);
        // One question for a person, however far apart in the library their titles are.
        Assert.Equal([(fan.Id, 3)], asked);
        Assert.Equal(1, database.Reads);
    }

    [Fact]
    public void AStateThatCannotBeReadIsNotAnEmptyWatchlist()
    {
        // More than one read holds, so that the reading goes on after it failed for somebody.
        var films = Enumerable.Range(603, 1200).Select(n => new Movie { Id = Guid.NewGuid(), Name = "Film " + n, ProviderIds = new() { ["Tmdb"] = n.ToString() } }).ToArray();
        var library = new Mock<ILibraryManager>();
        library.Holds(films);
        var (broken, fine) = (Person("broken"), Person("fine"));
        var states = new Mock<IUserDataManager>();
        states.Setup(s => s.GetUserDataBatch(It.IsAny<IReadOnlyList<BaseItem>>(), It.IsAny<User>())).Returns((IReadOnlyList<BaseItem> titles, User user) =>
            user.Id == broken.Id ? throw new IOException("locked") : titles.ToDictionary(title => title.Id, _ => new UserItemData { Key = "k", Likes = true }));
        var told = new List<Guid>();

        var read = LibraryWatchlists.Read(library.Object, states.Object, new UserTable(broken, fine).Likes([broken, fine], films.Select(film => film.Id)), [broken, fine], (user, _) => told.Add(user.Id), CancellationToken.None);

        Assert.Null(read.Of(broken));
        Assert.Equal(films.Select(film => film.Id), read.Of(fine)!.Select(title => title.Id));
        Assert.Equal([broken.Id], told);
    }
}
