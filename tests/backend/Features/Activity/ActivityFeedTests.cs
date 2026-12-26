using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity.Services;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using Moq;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;

namespace JE.Tests.Features.Activity;

// ActivityFeedBuilder (Features/Activity/Services) tests, moved verbatim from
// tests/backend/Features/DetailsProviders/ReviewActivityVisibilityTests.cs (round 13), with a copy of its one-line User helper.
public class ActivityFeedTests
{
    private static User User(Guid? id = null) => new("author", "default", "default") { Id = id ?? Guid.NewGuid() };

    [Fact]
    public void FeedFiltersBeforeLimitAndDoesNotReusePermissionsOrAuthorsAcrossRequests()
    {
        using var env = new CoreFixture();
        var viewer = User(); var author = User(); var blocked = Guid.NewGuid(); var allowed = Guid.NewGuid();
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        var allowedIds = new[] { allowed };
        // Library items are only visible to a query for a user that names the user's libraries.
        var folder = PlacedLibrary.OneForAll(library);
        var askedFor = new List<User?>();
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns<InternalItemsQuery>(query =>
        {
            askedFor.Add(query.User);
            return query.TopParentIds.Contains(folder) ? allowedIds : [];
        });
        library.Setup(x => x.GetItemById(allowed)).Returns(new Movie { Id = allowed, Name = "Visible movie" });
        var builder = new ActivityFeedBuilder(library.Object,new UserTable(author),repository.Object,env.Logger);
        var config = new PluginConfiguration { ActivityFeedShowWatched = true, HideReviewsFromHiddenUsers = true };
        var entries = new[] {new ActivityEntry { UserId = author.Id.ToString("N"), ItemId = blocked.ToString("N"), ActivityType = "Watched", OccurredAt = "2025-01-02T00:00:00Z" },
            new ActivityEntry { UserId = author.Id.ToString("N"), ItemId = allowed.ToString("N"), ActivityType = "Watched", OccurredAt = "2025-01-01T00:00:00Z", Completed = true, Progress = 1 }};
        var row = Assert.Single(builder.Build(entries, [], viewer, false, config, 1));
        Assert.Equal("author",row.UserName); Assert.True(row.Completed); Assert.Equal(1,row.Progress);
        library.Verify(x => x.GetItemById(blocked), Times.Never);
        Assert.All(askedFor, user => Assert.Same(viewer, user));
        allowedIds = [];
        Assert.Empty(builder.Build(entries, [], User(), false, config, 1));
        // A later request sees the author's new state.
        allowedIds = [allowed];
        var hiddenAuthor = User(author.Id); hiddenAuthor.SetPermission(PermissionKind.IsHidden,true);
        builder = new ActivityFeedBuilder(library.Object,new UserTable(hiddenAuthor),repository.Object,env.Logger);
        // The hidden-user setting is a review setting: the author's watched entries stay visible (#1160).
        Assert.Single(builder.Build(entries, [], viewer, false, config, 1));
        Assert.Single(builder.Build(entries, [], hiddenAuthor, false, config, 1));
        Assert.Single(builder.Build(entries, [], viewer, true, config, 1));
    }

    // Half a year of plays: whatever the viewer may see of them, and however far back the feed has to look, the library
    // is asked once about all of them, once about the hidden versions among the rest, and once about their titles, each
    // time with one more question about what the viewer's libraries do not hold. Never for the viewer's own list of views:
    // Jellyfin reads every collection for it.
    [Theory]
    [InlineData(20)]
    [InlineData(200)]
    public void AccessToTheWholeHistoryIsAskedOnce(int limit)
    {
        using var env = new CoreFixture();
        var viewer = User();
        var plays = Enumerable.Range(0, 500).Select(_ => Guid.NewGuid()).ToArray();
        // One in ten is open to the viewer, one in ten is a hidden version of an open title, the rest is closed.
        var open = plays.Where((_, i) => i % 10 == 0).ToHashSet();
        var versions = plays.Where((_, i) => i % 10 == 1).ToDictionary(id => id, _ => Guid.NewGuid());
        var titles = versions.Values.ToHashSet();
        var library = new Mock<ILibraryManager>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery query) =>
            query.ItemIds.Where(id => open.Contains(id) || titles.Contains(id) || (query.IncludeOwnedItems == true && versions.ContainsKey(id))).ToList());
        library.Setup(x => x.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => new Movie { Id = id, Name = id.ToString("N"), PrimaryVersionId = versions.TryGetValue(id, out var title) ? title : null });
        var entries = plays.Select((id, i) => new ActivityEntry { UserId = viewer.Id.ToString("N"), ItemId = id.ToString("N"), ActivityType = "Watched", OccurredAt = new DateTime(2025, 6, 30, 0, 0, 0, DateTimeKind.Utc).AddHours(-i).ToString("o"), Progress = 0.5 });

        var rows = new ActivityFeedBuilder(library.Object, new UserTable(), Mock.Of<IItemRepository>(), env.Logger)
            .Build(entries, [], viewer, false, new PluginConfiguration { ActivityFeedShowWatched = true }, limit);

        Assert.Equal(Math.Min(limit, 100), rows.Count);
        library.Verify(x => x.GetItemIds(It.IsAny<InternalItemsQuery>()), Times.Exactly(5));
        library.Verify(x => x.ConfigureUserAccess(It.IsAny<InternalItemsQuery>(), It.IsAny<User>()), Times.Never);
    }

    [Theory]
    [InlineData("Watched", false)] [InlineData("Watched", true)]
    [InlineData("Favorited", false)] [InlineData("Favorited", true)]
    [InlineData("Reviewed", false)] [InlineData("Reviewed", true)]
    public void DisabledFeedCategoriesNeverQueryLibraryWhileEnabledOnesReachIt(string category, bool enabled)
    {
        using var env = new CoreFixture();
        // The viewer is the author, so the author-visibility check cannot drop the entry:
        // only the category switch decides whether the library is asked.
        var viewer = User(); var itemId = Guid.NewGuid();
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        if (enabled)
        {
            PlacedLibrary.OneForAll(library);
            library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
            library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Visible movie", ProviderIds = new() { ["Tmdb"] = "42" } });
            repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        }
        var builder = new ActivityFeedBuilder(library.Object, new UserTable().Titles((itemId, "42")), repository.Object, env.Logger);
        var config = new PluginConfiguration
        {
            ActivityFeedShowWatched = enabled && category == "Watched", ActivityFeedShowFavorited = enabled && category == "Favorited",
            ActivityFeedShowReviewed = enabled && category == "Reviewed", HideReviewsFromHiddenUsers = true, HideReviewsFromDisabledUsers = true
        };
        var activity = category == "Reviewed" ? [] : new[] { new ActivityEntry { UserId = viewer.Id.ToString("N"), ItemId = itemId.ToString("N"), ActivityType = category, OccurredAt = "2025-01-01T00:00:00Z" } };
        var reviews = category == "Reviewed" ? new[] { new UserReview { UserId = viewer.Id.ToString("N"), TmdbId = "42", CreatedAt = "2025-01-01T00:00:00Z", Rating = 4 } } : [];
        var rows = builder.Build(activity, reviews, viewer, false, config, 5);
        if (!enabled)
        {
            // Not even a lookup: the feed builder swallows per-candidate lookup failures,
            // so a throwing mock could not prove this.
            Assert.Empty(rows);
            library.VerifyNoOtherCalls();
            repository.VerifyNoOtherCalls();
            return;
        }
        Assert.Equal(category, Assert.Single(rows).ActivityType);
        // One question about the viewer; before it, for favourites, which of them are people or genres.
        library.Verify(x => x.GetItemIds(It.Is<InternalItemsQuery>(query => query.User != null)), Times.Once);
        library.Verify(x => x.GetItemIds(It.Is<InternalItemsQuery>(query => query.User == null)), category == "Favorited" ? Times.Once : Times.Never);
    }

    [Theory]
    [InlineData("Watched", false)] [InlineData("Favorited", false)] [InlineData("Reviewed", true)]
    public void HiddenAndDisabledAuthorSettingsOnlyFilterReviews(string category, bool hidden)
    {
        using var env = new CoreFixture();
        var viewer = User(); var author = User(); var itemId = Guid.NewGuid();
        author.SetPermission(PermissionKind.IsHidden, true); author.SetPermission(PermissionKind.IsDisabled, true);
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Visible movie", ProviderIds = new() { ["Tmdb"] = "42" } });
        repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns(new List<Guid> { itemId });
        var builder = new ActivityFeedBuilder(library.Object, new UserTable(author).Titles((itemId, "42")), repository.Object, env.Logger);
        var config = new PluginConfiguration
        {
            ActivityFeedShowWatched = category == "Watched", ActivityFeedShowFavorited = category == "Favorited",
            ActivityFeedShowReviewed = category == "Reviewed", HideReviewsFromHiddenUsers = true, HideReviewsFromDisabledUsers = true
        };
        var activity = category == "Reviewed" ? [] : new[] { new ActivityEntry { UserId = author.Id.ToString("N"), ItemId = itemId.ToString("N"), ActivityType = category, OccurredAt = "2025-01-01T00:00:00Z" } };
        var reviews = category == "Reviewed" ? new[] { new UserReview { UserId = author.Id.ToString("N"), TmdbId = "42", CreatedAt = "2025-01-01T00:00:00Z", Rating = 4 } } : [];
        var rows = builder.Build(activity, reviews, viewer, false, config, 5);
        Assert.Equal(hidden ? 0 : 1, rows.Count());
        Assert.Single(builder.Build(activity, reviews, viewer, true, config, 5));
    }

    // On a server with 200 active people Jellyfin loaded each of them with some 300 rows of permissions and preferences.
    [Fact]
    public void ThePeopleOfTheFeedAreReadTogether()
    {
        using var env = new CoreFixture();
        var viewer = User(); var itemId = Guid.NewGuid();
        var people = Enumerable.Range(0, 60).Select(i => new User($"person {i}", "default", "default") { Id = Guid.NewGuid(), ProfileImage = i % 2 == 0 ? new ImageInfo("/avatar.png") : null }).ToArray();
        var library = new Mock<ILibraryManager>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([itemId]);
        library.Setup(x => x.GetItemById(itemId)).Returns(new Movie { Id = itemId, Name = "Visible movie" });
        var table = new UserTable(people);
        // The last one is deleted since: they have no name any more, and their id is none.
        ActivityEntry[] entries = [.. people.Select(p => p.Id).Append(Guid.NewGuid()).Select((id, i) => new ActivityEntry { UserId = id.ToString("N"), ItemId = itemId.ToString("N"), ActivityType = "Watched", OccurredAt = new DateTime(2025, 6, 30, 0, 0, 0, DateTimeKind.Utc).AddHours(-i).ToString("o") })];

        var rows = new ActivityFeedBuilder(library.Object, table, Mock.Of<IItemRepository>(), env.Logger)
            .Build(entries, [], viewer, false, new PluginConfiguration { HideReviewsFromHiddenUsers = false, HideReviewsFromDisabledUsers = false }, 200);

        Assert.Equal([.. people.Select(p => (p.Username, p.ProfileImage != null)), ("", false)], rows.Select(row => (row.UserName, row.UserHasPrimaryImage)));
        Assert.Equal(1, table.Reads);
    }

    [Fact]
    public void CancellationStopsTheFeedBeforeTheLibrary()
    {
        using var env = new CoreFixture();
        var library = new Mock<ILibraryManager>(MockBehavior.Strict);
        var builder = new ActivityFeedBuilder(library.Object,new UserTable(),Mock.Of<IItemRepository>(),env.Logger);
        var entry = new ActivityEntry { UserId = Guid.NewGuid().ToString("N"), ItemId = Guid.NewGuid().ToString("N"), ActivityType = "Watched", OccurredAt = "2025-01-01T00:00:00Z" };
        using var cancelled = new CancellationTokenSource(); cancelled.Cancel();
        Assert.Throws<OperationCanceledException>(() => builder.Build([entry], [], User(), false, new PluginConfiguration(), 1, cancelled.Token));
    }

    [Fact]
    public void ReviewsOfManyTitlesAreLookedUpTogetherEachKindOnItsOwn()
    {
        using var env = new CoreFixture();
        var viewer = User();
        // Films and series with the same numbers, one film twice, 500 films nobody reviewed, and a review of a title that is
        // not there.
        BaseItem Title(bool film, int number) => film
            ? new Movie { Id = Guid.NewGuid(), Name = $"Film {number}", ProviderIds = new() { ["Tmdb"] = $"{number}" } }
            : new MediaBrowser.Controller.Entities.TV.Series { Id = Guid.NewGuid(), Name = $"Series {number}", ProviderIds = new() { ["Tmdb"] = $"{number}" } };
        BaseItem[] titles = [.. Enumerable.Range(1, 40).SelectMany(n => new[] { Title(true, n), Title(false, n) }), Title(true, 7), .. Enumerable.Range(1000, 500).Select(n => Title(true, n))];
        var library = new Mock<ILibraryManager>(); var repository = new Mock<IItemRepository>();
        PlacedLibrary.OneForAll(library);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => [.. q.ItemIds]);
        library.Setup(x => x.GetItemById(It.IsAny<Guid>())).Returns((Guid id) => titles.FirstOrDefault(t => t.Id == id));
        int asked = 0, looked = 0;
        repository.Setup(x => x.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
        {
            asked++;
            var numbers = q.HasAnyProviderIds?["Tmdb"] ?? [q.HasAnyProviderId["Tmdb"]];
            // Jellyfin compares the numbers of every title it was not told to leave out.
            var among = titles.Where(t => q.ItemIds.Length == 0 || q.ItemIds.Contains(t.Id)).ToArray();
            looked += among.Length;
            return [.. among.Where(t => q.IncludeItemTypes.Contains(t.GetBaseItemKind()) && numbers.Contains(t.ProviderIds["Tmdb"])).Select(t => t.Id)];
        });
        var reviews = Enumerable.Range(1, 41).SelectMany(n => new[] { "movie", "tv" }.Select(type => new UserReview
        {
            UserId = viewer.Id.ToString("N"), MediaType = type, TmdbId = $"{n}", CreatedAt = $"2026-01-01T00:{n:00}:{(type == "tv" ? 0 : 1):00}Z", Rating = 4, Content = $"{type} {n}",
        })).ToArray();

        var table = new UserTable().Titles(titles);
        var rows = new ActivityFeedBuilder(library.Object, table, repository.Object, env.Logger)
            .Build([], reviews, viewer, false, new PluginConfiguration(), 200);

        Assert.Equal(Enumerable.Range(1, 40).Reverse().SelectMany(n => new[] { $"movie {n}", $"tv {n}" }), rows.Select(r => r.Content));
        Assert.All(rows, row => Assert.Equal(
            row.Content!.Replace("movie", "Film").Replace("tv", "Series"),
            (string)row.Item.GetType().GetProperty("Name")!.GetValue(row.Item)!));
        // 82 reviews are two pages: a query for the films and one for the series of each.
        Assert.InRange(asked, 1, 4);
        // The titles of each page are looked at once for its films and once for its series, never the rest of the library.
        Assert.InRange(looked, 81, 2 * 81);

        // Nobody changed the library, so the next feed asks none of it again, also about the title that is not there.
        string[] Feed(User of) => [.. new ActivityFeedBuilder(library.Object, table, repository.Object, env.Logger)
            .Build([], reviews, of, true, new PluginConfiguration(), 200).Select(r => r.Content!)];
        var before = asked;
        Assert.Equal(rows.Select(r => r.Content), Feed(viewer));
        Assert.Equal(before, asked);

        // The title arrives; and what a viewer may open is asked anew, whoever asked before.
        titles = [.. titles, Title(true, 41)];
        table.Titles(titles[^1]);
        library.Raise(l => l.ItemAdded += null, library.Object, new ItemChangeEventArgs { Item = titles[^1] });
        Assert.Equal("movie 41", Feed(viewer)[0]);
        library.Setup(x => x.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([]);
        Assert.Empty(Feed(User()));
    }
}
