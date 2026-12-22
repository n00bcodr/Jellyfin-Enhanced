using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using Moq;

namespace JE.Tests;

// TrustedUsers (#1180): non-admins the admin names get what is otherwise admin-only, nothing more.
public class TrustedUsersTests
{
    private static User User(Guid? id = null) => new("viewer", "default", "default") { Id = id ?? Guid.NewGuid() };

    [Fact]
    public void ListMatchesByIdIgnoringDashesCaseAndSpacingAndNeverMatchesEmpty()
    {
        var listed = Guid.NewGuid();
        var config = new PluginConfiguration { TrustedUsers = $" {listed.ToString("D").ToUpperInvariant()} ,{Guid.NewGuid():N}\n" };
        Assert.True(config.IsTrustedUser(listed));
        Assert.False(config.IsTrustedUser(Guid.NewGuid()));
        Assert.False(config.IsTrustedUser(Guid.Empty));
        Assert.False(new PluginConfiguration().IsTrustedUser(listed));
        Assert.False(new PluginConfiguration { TrustedUsers = Guid.Empty.ToString("N") }.IsTrustedUser(Guid.Empty));
    }

    [Fact]
    public void ActivityFeedOwnOnlyStillHoldsForUsersNotListed()
    {
        using var env = new CoreFixture();
        var trusted = User(); var plain = User(); var author = User(); var itemId = Guid.NewGuid();
        var library = new Mock<ILibraryManager>(); var users = new Mock<IUserManager>(); var repository = new Mock<IItemRepository>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Movie" });
        repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        users.Setup(x => x.GetUserById(author.Id)).Returns(author);
        var builder = new ActivityFeedBuilder(library.Object, users.Object, repository.Object, env.Logger);
        var config = new PluginConfiguration { ActivityFeedShowWatched = true, ActivityFeedOwnOnlyForNonAdmins = true, TrustedUsers = trusted.Id.ToString("N") };
        var entries = new[] { new ActivityEntry { UserId = author.Id.ToString("N"), ItemId = itemId.ToString("N"), ActivityType = "Watched", OccurredAt = "2025-01-01T00:00:00Z" } };

        Assert.Single(builder.Build(entries, [], trusted, false, config, 10));
        Assert.Empty(builder.Build(entries, [], plain, false, config, 10));
        // Turning the limit off shows everyone the same feed again.
        config.ActivityFeedOwnOnlyForNonAdmins = false;
        Assert.Single(builder.Build(entries, [], plain, false, config, 10));
    }
}
