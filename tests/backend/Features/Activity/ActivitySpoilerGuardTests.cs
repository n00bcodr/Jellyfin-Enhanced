using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Activity;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Features.Activity;

/// <summary>
/// The Activity feed applies the viewer's Spoiler Guard the way the other rows JE builds do: an unwatched episode
/// of a guarded series is listed without its title, and reviews of a guarded title are not shown.
/// </summary>
[Collection("Plugin singleton")]
public class ActivitySpoilerGuardTests
{
    internal sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        public User Author { get; } = new("author", "default", "default") { Id = Guid.NewGuid() };
        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<IItemRepository> Repository { get; } = new();
        public Mock<IUserDataManager> Data { get; } = new();
        public Series Show { get; } = new() { Id = Guid.NewGuid(), Name = "Show" };
        public Movie Film { get; } = new() { Id = Guid.NewGuid(), Name = "Film" };
        /// <summary>The films and series Jellyfin finds by their TMDB numbers.</summary>
        public List<BaseItem> Titles { get; } = [];
        public Episode Watched { get; }
        public Episode Unwatched { get; }
        public PluginConfiguration Config => Plugin.Plugin.Configuration;
        private readonly SpoilerSeerrRedactor redactor;

        public Lab()
        {
            Config.ActivityFeedEnabled = true;
            Config.SpoilerBlurEnabled = true;
            // Stored reviews reach the feed only while user reviews are switched on.
            Config.ShowUserReviews = true;
            Users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            Users.Setup(u => u.GetUserById(Author.Id)).Returns(Author);
            Show.ProviderIds["Tmdb"] = "1433";
            Film.ProviderIds["Tmdb"] = "550";
            Watched = Episode(1, "Pilot");
            Unwatched = Episode(2, "The one where the hero dies");
            foreach (var item in new BaseItem[] { Show, Film, Watched, Unwatched })
                Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            // Every item is in a library the viewer may open; access is not what this test is about.
            PlacedLibrary.OneForAll(Library);
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.ItemIds.ToList());
            // The viewer has seen the pilot and not the second episode.
            Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == Show.Id && q.IsPlayed == null))).Returns([Watched, Unwatched]);
            Library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => q.ItemIds.Where(id => id == Watched.Id).ToList());
            Repository.Setup(r => r.GetItemIdsList(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) =>
                [.. Titles.Where(t => q.ItemIds.Contains(t.Id) && q.HasAnyProviderIds["Tmdb"].Contains(t.ProviderIds.GetValueOrDefault("Tmdb"))
                    && (q.IncludeItemTypes.Length == 0 || q.IncludeItemTypes.Contains(t.GetBaseItemKind()))).Select(t => t.Id)]);
            Titles.AddRange([Show, Film]);

            var manager = Plugin.Core.Manager;
            manager.RecordActivity(Author.Id.ToString("N"), Watched.Id.ToString("N"), "Watched", "2026-11-01T10:00:00Z", completed: true, progress: 1);
            manager.RecordActivity(Author.Id.ToString("N"), Unwatched.Id.ToString("N"), "Watched", "2026-11-01T11:00:00Z", completed: true, progress: 1);
            manager.UpsertReview(Author.Id.ToString("N"), "tv", "1433", "Shocked that the hero dies", 2, "2026-11-01T12:00:00Z");
            manager.UpsertReview(Author.Id.ToString("N"), "movie", "550", "Great film", 5, "2026-11-01T13:00:00Z");

            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), Users.Object,
                new SpoilerIdentityService(Users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(manager, Library.Object, Plugin.Core.Logger, identities);
            redactor = new SpoilerSeerrRedactor(resolver, Library.Object, Users.Object, Data.Object,
                SeriesProgressFake.Service(Library.Object, Users.Object, Data.Object, Plugin.Core.Logger));
        }

        /// <summary>A season somebody else marked as a favourite.</summary>
        public Season AddFavouriteSeason(int? number, string name)
        {
            var season = new Season { Id = Guid.NewGuid(), Name = name, SeriesId = Show.Id, SeriesName = Show.Name, IndexNumber = number };
            Library.Setup(l => l.GetItemById(season.Id)).Returns(season);
            Plugin.Core.Manager.RecordActivity(Author.Id.ToString("N"), season.Id.ToString("N"), "Favorited", "2026-11-01T09:00:00Z");
            return season;
        }

        private Episode Episode(int number, string name) => new()
        {
            Id = Guid.NewGuid(), Name = name, SeriesId = Show.Id, SeriesName = Show.Name, ParentIndexNumber = 1, IndexNumber = number
        };

        /// <summary>Turns Spoiler Guard on for the series, through the production save path.</summary>
        public void GuardShow(SpoilerBlurUserPrefs? prefs = null)
        {
            var state = new UserSpoilerBlur { Prefs = prefs ?? new() };
            state.Series[Show.Id.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        /// <summary>Turns Spoiler Guard on for the film.</summary>
        public void GuardFilm(bool watched)
        {
            Data.Setup(d => d.GetUserData(Viewer, Film)).Returns(new UserItemData { Key = "film", Played = watched });
            var state = new UserSpoilerBlur();
            state.Movies[Film.Id.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        /// <summary>GET /JellyfinEnhanced/activity as the viewer: each row as "type|item name|review text".</summary>
        public List<string> Feed()
        {
            var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(Get()).Value);
            return body.GetProperty("items").EnumerateArray().Select(row =>
                $"{row.GetProperty("ActivityType").GetString()}|{row.GetProperty("Item").GetProperty("Name").GetString()}|{row.GetProperty("Content").GetString()}").ToList();
        }

        public IActionResult Get()
        {
            var controller = (JeActivityController)ApiAssetTests.Controller(typeof(JeActivityController), Plugin.Core,
                Library.Object, Users.Object, Plugin.Core.Manager, Repository.Object, redactor, new UserTable(Viewer, Author).Titles([.. Titles]).Episodes(Watched, Unwatched));
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", Viewer.Id.ToString()), new Claim(ClaimTypes.Role, "User")], "test"));
            return controller.GetActivityFeed();
        }

        public void Dispose() => Plugin.Dispose();
    }

    [Fact]
    public void AGuardedSeriesKeepsItsUnwatchedEpisodeTitlesAndReviewsOutOfTheFeed()
    {
        using var lab = new Lab();
        lab.GuardShow();

        Assert.Equal(
        [
            "Reviewed|Film|Great film",
            "Watched|Season 1, Episode 2|",
            "Watched|Pilot|",
        ], lab.Feed());
    }

    // As on their pages: a review of an episode opens once the viewer has watched it, that of a season once they have begun it,
    // and those of the series stay out.
    [Fact]
    public void ReviewsOfWatchedEpisodesOfAGuardedSeriesAreInTheFeed()
    {
        using var lab = new Lab();
        foreach (var (key, text) in new[] { (":s1:e1", "What a pilot"), (":s1:e2", "The hero dies"), (":s1:e9", "In no library") })
            lab.Plugin.Core.Manager.UpsertReview(lab.Author.Id.ToString("N"), "tv", "1433" + key, text, 4, "2026-11-01T14:00:00Z");
        lab.GuardShow();

        Assert.Equal(["Reviewed|Film|Great film", "Reviewed|Show|What a pilot"], lab.Feed().Where(row => row.StartsWith("Reviewed", StringComparison.Ordinal)).Order());
        // A film is guarded until it was watched.
        lab.GuardFilm(watched: false);
        Assert.DoesNotContain(lab.Feed(), row => row.StartsWith("Reviewed", StringComparison.Ordinal) && row.Contains("Film", StringComparison.Ordinal));
        lab.GuardFilm(watched: true);
        Assert.Contains("Reviewed|Film|Great film", lab.Feed());
    }

    [Fact]
    public void ASeriesWithoutProviderIdsIsMatchedByItsLibraryItem()
    {
        using var lab = new Lab();
        lab.Show.ProviderIds.Clear();
        lab.GuardShow();

        Assert.Contains("Watched|Season 1, Episode 2|", lab.Feed());
        Assert.DoesNotContain("Watched|The one where the hero dies|", lab.Feed());
    }

    [Fact]
    public void WithoutSpoilerGuardOrWithItsTogglesOffTheFeedIsUnchanged()
    {
        using var lab = new Lab();
        string[] whole =
        [
            "Reviewed|Film|Great film",
            "Reviewed|Show|Shocked that the hero dies",
            "Watched|The one where the hero dies|",
            "Watched|Pilot|",
        ];
        Assert.Equal(whole, lab.Feed());

        // The viewer's own opt-outs from title replacement and review hiding.
        lab.GuardShow(new SpoilerBlurUserPrefs { ReplaceEpisodeTitles = false, HideReviews = false });
        Assert.Equal(whole, lab.Feed());

        // The administrator's switches.
        lab.GuardShow();
        lab.Config.SpoilerReplaceTitle = false;
        lab.Config.SpoilerStripReviews = false;
        Assert.Equal(whole, lab.Feed());
    }

    // As Jellyfin's own answers name a season for this viewer: season 1 is the way in, a later one keeps its name once
    // an episode of it was watched.
    [Theory]
    [InlineData(3, "Season 3")]
    [InlineData(1, "The Fall of the King")]
    [InlineData(null, "Overview hidden")]
    public void AGuardedSeriesKeepsTheNamesOfItsUnstartedSeasonsOutOfTheFeed(int? number, string shown)
    {
        using var lab = new Lab();
        lab.Config.SpoilerOverviewPlaceholder = "Overview hidden";
        lab.AddFavouriteSeason(number, "The Fall of the King");
        Assert.Contains("Favorited|The Fall of the King|", lab.Feed());
        lab.GuardShow();
        Assert.Contains($"Favorited|{shown}|", lab.Feed());
        lab.GuardShow(new SpoilerBlurUserPrefs { ReplaceEpisodeTitles = false });
        Assert.Contains("Favorited|The Fall of the King|", lab.Feed());
    }

    [Theory]
    [InlineData(true, "The Fall of the King")]
    [InlineData(false, "Season 3")]
    public void AGuardedSeasonKeepsItsNameOnceTheViewerStartedIt(bool watched, string shown)
    {
        var (library, configuration) = (BaseItem.LibraryManager, BaseItem.ConfigurationManager);
        using var lab = new Lab();
        try
        {
            BaseItem.LibraryManager = lab.Library.Object;
            BaseItem.ConfigurationManager = Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(c => c.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            lab.Show.PresentationUniqueKey = "show";
            var season = lab.AddFavouriteSeason(3, "The Fall of the King");
            var episode = new Episode { Id = Guid.NewGuid(), SeriesId = lab.Show.Id, SeasonId = season.Id, ParentIndexNumber = 3, IndexNumber = 1 };
            lab.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == lab.Show.Id))).Returns([season, episode]);
            lab.Library.Setup(l => l.Sort(It.IsAny<IEnumerable<BaseItem>>(), It.IsAny<User>(), It.IsAny<IEnumerable<Jellyfin.Data.Enums.ItemSortBy>>(), It.IsAny<Jellyfin.Database.Implementations.Enums.SortOrder>()))
                .Returns((IEnumerable<BaseItem> items, User _, IEnumerable<Jellyfin.Data.Enums.ItemSortBy> _, Jellyfin.Database.Implementations.Enums.SortOrder _) => items);
            lab.Data.Setup(d => d.GetUserData(lab.Viewer, episode)).Returns(new UserItemData { Key = "e", Played = watched });
            lab.GuardShow();
            Assert.Contains($"Favorited|{shown}|", lab.Feed());
        }
        finally
        {
            (BaseItem.LibraryManager, BaseItem.ConfigurationManager) = (library, configuration);
        }
    }
}
