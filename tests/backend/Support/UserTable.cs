using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using MediaBrowser.Controller.Entities;
using Microsoft.EntityFrameworkCore;

namespace JE.Tests;

/// <summary>Jellyfin's database with these users in it, and how often it was opened.</summary>
internal sealed class UserTable : IDbContextFactory<JellyfinDbContext>
{
    private static readonly Guid Deleted = new("00000000-0000-0000-0000-000000000001");
    private readonly Features.Calendar.IntegrationCalendarTests.CalendarDatabase _database = new();

    public UserTable(params User[] users)
    {
        using var db = _database.CreateDbContext();
        db.Users.AddRange(users);
        db.SaveChanges();
    }

    /// <summary>The numbers these titles have at TMDB, as Jellyfin keeps them.</summary>
    public UserTable Titles(params (Guid Item, string Tmdb)[] numbers)
    {
        using var db = _database.CreateDbContext();
        db.BaseItemProviders.AddRange(numbers.Select(n => new BaseItemProvider { Item = null!, ItemId = n.Item, ProviderId = "Tmdb", ProviderValue = n.Tmdb }));
        db.SaveChanges();
        return this;
    }

    public UserTable Titles(params BaseItem[] items) => Titles([.. items.Where(item => item.ProviderIds.ContainsKey("Tmdb")).Select(item => (item.Id, item.ProviderIds["Tmdb"]))]);

    /// <summary>These episodes, by their series and their numbers.</summary>
    public UserTable Episodes(params MediaBrowser.Controller.Entities.TV.Episode[] episodes)
    {
        using var db = _database.CreateDbContext();
        db.BaseItems.AddRange(episodes.Select(episode => new BaseItemEntity { Id = episode.Id, Type = typeof(MediaBrowser.Controller.Entities.TV.Episode).FullName!, SeriesId = episode.SeriesId, ParentIndexNumber = episode.ParentIndexNumber, IndexNumber = episode.IndexNumber }));
        db.SaveChanges();
        return this;
    }

    /// <summary>A like of each of these users for each of these titles. Whether it counts is for the mock of Jellyfin to say.</summary>
    public UserTable Likes(IEnumerable<User> users, params IEnumerable<Guid> titles) => States(from user in users from title in titles select new UserData { Item = null!, ItemId = title, User = null!, UserId = user.Id, CustomDataKey = "liked", Likes = true, Rating = 10 });

    /// <summary>These records of what users think of titles.</summary>
    public UserTable States(params IEnumerable<UserData> states)
    {
        using var db = _database.CreateDbContext();
        db.UserData.AddRange(states);
        db.SaveChanges();
        return this;
    }

    /// <summary>
    /// A title was deleted, and Jellyfin keeps what this user had of it under these names (its ids), until it gives it to the
    /// next copy with one of them.
    /// </summary>
    public UserTable KeepsAside(User user, UserItemData had, params string[] names) => States(names.Select(name => new UserData
    {
        Item = null, ItemId = Deleted, User = null, UserId = user.Id, CustomDataKey = name, RetentionDate = new DateTime(2026, 5, 1),
        Played = had.Played, PlayCount = had.PlayCount, LastPlayedDate = had.LastPlayedDate, IsFavorite = had.IsFavorite, Rating = had.Rating,
    }));

    /// <summary>Jellyfin has given back what it kept.</summary>
    public void KeepsNothingAside()
    {
        using var db = _database.CreateDbContext();
        db.UserData.RemoveRange(db.UserData.Where(state => state.ItemId == Deleted));
        db.SaveChanges();
    }

    public int Reads { get; private set; }

    public JellyfinDbContext CreateDbContext()
    {
        Reads++;
        return _database.CreateDbContext();
    }
}
