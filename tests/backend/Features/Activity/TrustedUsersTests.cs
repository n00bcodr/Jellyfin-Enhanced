using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using Moq;

namespace JE.Tests.Features.Activity;

// TrustedUsers (#1180): non-admins the admin names get what is otherwise admin-only, nothing more. The list itself, and
// everyone's Activity Feed entries. Active Streams: ApiActiveStreamsAccessTests. Download History: Features/Downloads.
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
        // Settings saved by hand or by another tool.
        Assert.False(new PluginConfiguration { TrustedUsers = null! }.IsTrustedUser(listed));
        Assert.False(new PluginConfiguration { TrustedUsers = ",\r\n - ,*,all" }.IsTrustedUser(listed));
        Assert.False(new PluginConfiguration { TrustedUsers = $"{listed:N}{Guid.NewGuid():N},{listed.ToString("N")[..31]}" }.IsTrustedUser(listed));
    }

    [Fact]
    public void ActivityFeedOwnOnlyStillHoldsForUsersNotListed()
    {
        using var env = new CoreFixture();
        var trusted = User(); var plain = User(); var author = User(); var itemId = Guid.NewGuid();
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Movie", ProviderIds = new() { ["Tmdb"] = "1" } });
        repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        var builder = new ActivityFeedBuilder(library.Object, new UserTable(author).Titles((itemId, "1")), repository.Object, env.Logger);
        var config = new PluginConfiguration { ActivityFeedShowWatched = true, ActivityFeedOwnOnlyForNonAdmins = true, TrustedUsers = trusted.Id.ToString("N") };
        var entries = new[] { new ActivityEntry { UserId = author.Id.ToString("N"), ItemId = itemId.ToString("N"), ActivityType = "Watched", OccurredAt = "2025-01-01T00:00:00Z" } };

        Assert.Single(builder.Build(entries, [], trusted, false, config, 10));
        Assert.Empty(builder.Build(entries, [], plain, false, config, 10));
        // Turning the limit off shows everyone the same feed again.
        config.ActivityFeedOwnOnlyForNonAdmins = false;
        Assert.Single(builder.Build(entries, [], plain, false, config, 10));
        // A trusted user still sees only what their libraries hold.
        config.ActivityFeedOwnOnlyForNonAdmins = true;
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid>());
        Assert.Empty(builder.Build(entries, [], trusted, false, config, 10));
    }

    [Theory]
    [InlineData(PermissionKind.IsHidden)]
    [InlineData(PermissionKind.IsDisabled)]
    public void HiddenAndDisabledAuthorsStayHiddenFromATrustedUser(PermissionKind state)
    {
        using var env = new CoreFixture();
        var trusted = User(); var author = User(); var itemId = Guid.NewGuid();
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Movie", ProviderIds = new() { ["Tmdb"] = "1" } });
        repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        var builder = new ActivityFeedBuilder(library.Object, new UserTable(author).Titles((itemId, "1")), repository.Object, env.Logger);
        var config = new PluginConfiguration
        {
            ActivityFeedShowReviewed = true, HideReviewsFromHiddenUsers = true, HideReviewsFromDisabledUsers = true,
            ActivityFeedOwnOnlyForNonAdmins = true, TrustedUsers = trusted.Id.ToString("N")
        };
        var reviews = new[] { new UserReview { UserId = author.Id.ToString("N"), TmdbId = "1", MediaType = "movie", Content = "Good", CreatedAt = "2025-01-01T00:00:00Z" } };

        Assert.Single(builder.Build([], reviews, trusted, false, config, 10));
        author.SetPermission(state, true);
        builder = new ActivityFeedBuilder(library.Object, new UserTable(author).Titles((itemId, "1")), repository.Object, env.Logger);
        Assert.Empty(builder.Build([], reviews, trusted, false, config, 10));
        Assert.Single(builder.Build([], reviews, User(), true, config, 10));
    }
}
