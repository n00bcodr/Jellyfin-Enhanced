using Jellyfin.Database.Implementations;
using Jellyfin.Database.Implementations.Entities;
using Microsoft.EntityFrameworkCore;

namespace JE.Tests;

/// <summary>Jellyfin's database with these users in it, and how often it was opened.</summary>
internal sealed class UserTable : IDbContextFactory<JellyfinDbContext>
{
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

    public UserTable Titles(params MediaBrowser.Controller.Entities.BaseItem[] items) => Titles([.. items.Where(item => item.ProviderIds.ContainsKey("Tmdb")).Select(item => (item.Id, item.ProviderIds["Tmdb"]))]);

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

    public int Reads { get; private set; }

    public JellyfinDbContext CreateDbContext()
    {
        Reads++;
        return _database.CreateDbContext();
    }
}
