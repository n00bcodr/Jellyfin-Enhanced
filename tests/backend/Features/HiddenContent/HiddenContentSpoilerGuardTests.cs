using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Lab = JE.Tests.Features.Chrome.ActiveStreamsSpoilerGuardTests.Lab;

namespace JE.Tests.Features.HiddenContent;

/// <summary>
/// The Hidden Content list names what it hides: an episode's title follows the reader's Spoiler Guard, and the file keeps
/// the real one for when the episode is watched.
/// </summary>
[Collection("Plugin singleton")]
public class HiddenContentSpoilerGuardTests
{
    private const string Title = "The one where the hero dies";
    private const string File = "hidden-content.json";

    private static JeHiddenContentController Controller(Lab lab)
    {
        lab.Library.Setup(l => l.GetItemById<BaseItem>(It.IsAny<Guid>(), It.IsAny<User>())).Returns((Guid id, User _) => lab.Library.Object.GetItemById(id));
        var controller = (JeHiddenContentController)ApiAssetTests.Controller(typeof(JeHiddenContentController), lab.Plugin.Core,
            lab.Users.Object, lab.Library.Object, lab.Plugin.Core.Manager, lab.Redactor);
        controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(lab.Viewer.Id, true);
        return controller;
    }

    private static string Key(Lab lab) => lab.Viewer.Id.ToString("N");

    private static UserHiddenContent Read(Lab lab) => Assert.IsType<UserHiddenContent>(Assert.IsType<OkObjectResult>(Controller(lab).GetUserHiddenContent(Key(lab))).Value);

    private static string[] Names(UserHiddenContent list) => list.Items.Values.Select(i => i.Name).ToArray();

    private static string[] Stored(Lab lab) => Names(lab.Plugin.Core.Manager.GetUserConfigurationStrict<UserHiddenContent>(Key(lab), File));

    private static string? HideFromNextUp(Lab lab, BaseItem item)
        => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(Controller(lab).HideFromNextUp(item.Id.ToString("N"))).Value).GetProperty("entry").GetProperty("Name").GetString();

    [Fact]
    public void AnEpisodeRemovedFromNextUpIsListedWithoutItsTitleUntilItIsWatched()
    {
        using var lab = new Lab();
        Assert.Equal(Title, HideFromNextUp(lab, lab.Unwatched));
        Assert.Equal([Title], Names(Read(lab)));

        lab.GuardShow();
        Assert.Equal("Season 1, Episode 2", HideFromNextUp(lab, lab.Unwatched));
        Assert.Equal("Pilot", HideFromNextUp(lab, lab.Watched));
        var list = Read(lab);
        Assert.Equal(["Season 1, Episode 2", "Pilot"], Names(list));
        Assert.Equal(["Season 1, Episode 2", "Pilot"], Names(lab.Bootstrap().UserSettings.HiddenContent!));
        Assert.Equal([Title, "Pilot"], Stored(lab));

        // The page saves the whole list back, as it was given it, after hiding or unhiding anything.
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), list));
        Assert.Equal([Title, "Pilot"], Stored(lab));

        lab.Seen.Add(lab.Unwatched);
        Assert.Equal([Title, "Pilot"], Names(Read(lab)));
    }

    // Hidden in the seconds before Jellyfin has read the file in, an episode is stored under its file's name, without its series.
    [Fact]
    public void AnEpisodeHiddenBeforeJellyfinHasReadItInIsListedWithoutItsFileName()
    {
        using var lab = new Lab();
        var arrived = lab.PlayUnread();
        Assert.Equal(arrived.Name, HideFromNextUp(lab, arrived));
        Assert.Equal([arrived.Name], Names(Read(lab)));
        lab.GuardShow();
        Assert.Equal([string.Empty], Names(Read(lab)));
        Assert.Equal([arrived.Name], Stored(lab));
    }

    // Its card hides it everywhere with what the page knows: the name the guard gives it, and more numbers than the list had.
    [Theory]
    [InlineData("as the server stored it")]
    [InlineData("without a type or a show")]
    [InlineData("under the other spelling of its id")]
    [InlineData("without its number")]
    [InlineData("with nothing to call it")]
    [InlineData("the guard went off meanwhile")]
    public void AnEpisodeHiddenAgainWhileItsTitleIsHiddenKeepsItsStoredName(string how)
    {
        using var lab = new Lab();
        lab.GuardShow();
        if (how == "without its number") lab.Unwatched.IndexNumber = null;
        HideFromNextUp(lab, lab.Unwatched);
        var id = lab.Unwatched.Id;
        if (how == "without a type or a show")
        {
            lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, new UserHiddenContent { Items = { [id.ToString()] = new() { ItemId = id.ToString(), Name = Title } } });
        }

        var list = Read(lab);
        Assert.True(list.Items.Remove(id.ToString()));
        list.Items[how == "under the other spelling of its id" ? id.ToString("N") : id.ToString()] = new()
        {
            ItemId = id.ToString("N"), Type = "Episode", TmdbId = "5551", SeriesId = lab.Show.Id.ToString("N"), SeriesName = "Show", SeasonNumber = 1, EpisodeNumber = lab.Unwatched.IndexNumber, HideScope = "global",
            Name = how switch { "without its number" => lab.Config.SpoilerOverviewPlaceholder, "with nothing to call it" => "", _ => "Season 1, Episode 2" },
        };
        if (how == "the guard went off meanwhile") lab.Config.SpoilerReplaceTitle = false;
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), list));

        var stored = Assert.Single(lab.Plugin.Core.Manager.GetUserConfigurationStrict<UserHiddenContent>(Key(lab), File).Items.Values);
        Assert.Equal((Title, "Episode", "5551", "global"), (stored.Name, stored.Type, stored.TmdbId, stored.HideScope));
        lab.Seen.Add(lab.Unwatched);
        Assert.Equal([Title], Names(Read(lab)));
    }

    // An administrator looks at another user's list, and guards the show for themselves.
    [Fact]
    public void AnAdministratorReadingSomeoneElsesListDoesNotSeeTheTitlesTheyGuard()
    {
        using var lab = new Lab();
        lab.Config.HiddenContentEnabled = lab.Config.HiddenContentAdmin = true;
        var other = new User("other", "default", "default") { Id = Guid.NewGuid() };
        lab.Users.Setup(u => u.GetUserById(other.Id)).Returns(other);
        lab.Plugin.Core.Manager.SaveUserConfiguration(other.Id.ToString("N"), File, new UserHiddenContent
        {
            Items = { ["e"] = new HiddenContentItem { ItemId = lab.Unwatched.Id.ToString(), Type = "Episode", Name = Title, SeriesId = lab.Show.Id.ToString(), SeasonNumber = 1, EpisodeNumber = 2 } }
        });
        string? Name() => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(Controller(lab).GetUserHiddenContentForAdmin(other.Id.ToString("N"))).Value)
            .GetProperty("hiddenContent").GetProperty("Items").GetProperty("e").GetProperty("Name").GetString();
        Assert.Equal(Title, Name());
        lab.GuardShow();
        Assert.Equal("Season 1, Episode 2", Name());
    }

    // The second file of a split episode is a video named after its file; an entry can lack the numbers its label needs.
    [Fact]
    public void AnEntryThatOnlyPointsAtAGuardedEpisodeIsNotNamedEitherAndKeepsItsStoredName()
    {
        using var lab = new Lab();
        lab.GuardShow();
        var part = new Video { Id = Guid.NewGuid(), OwnerId = lab.Unwatched.Id, Name = Title + " - part2", Path = "/media/" + Title + " - part2.mkv" };
        lab.Unwatched.AdditionalParts = [part.Path];
        lab.Library.Setup(l => l.GetItemById(part.Id)).Returns(part);
        var unnumbered = new Episode { Id = Guid.NewGuid(), SeriesId = lab.Show.Id, Name = "Special: he dies" };
        lab.Library.Setup(l => l.GetItemById(unnumbered.Id)).Returns(unnumbered);
        var extra = new Video { Id = Guid.NewGuid(), OwnerId = lab.Show.Id, ExtraType = MediaBrowser.Model.Entities.ExtraType.DeletedScene, Name = "He dies" };
        lab.Library.Setup(l => l.GetItemById(extra.Id)).Returns(extra);
        Assert.Equal("Part 2", HideFromNextUp(lab, part));
        Assert.Equal("Deleted Scene", HideFromNextUp(lab, extra));
        Assert.Equal("", HideFromNextUp(lab, unnumbered));
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), Read(lab)));
        Assert.Equal([part.Name, extra.Name, unnumbered.Name], Stored(lab));
    }

    [Fact]
    public void ANameTheUserSavesForAnythingElseIsSavedAsSent()
    {
        using var lab = new Lab();
        lab.GuardShow();
        UserHiddenContent List(string film, string episode) => new()
        {
            Items =
            {
                ["film"] = new HiddenContentItem { ItemId = Guid.NewGuid().ToString(), Type = "Movie", Name = film },
                ["episode"] = new HiddenContentItem { ItemId = lab.Watched.Id.ToString(), Type = "Episode", Name = episode, SeasonNumber = 1, EpisodeNumber = 1 },
            }
        };
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), List("Film", "Pilot")));
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), List("", "Pilot, renamed")));
        Assert.Equal(["", "Pilot, renamed"], Stored(lab));
    }

    // A season is hidden with the button on its card, which stores its name; its number is stored as an episode's.
    [Fact]
    public void ASeasonNotStartedIsListedAsTheLibraryNamesItAndKeepsItsStoredName()
    {
        using var lab = new Lab();
        (lab.Config.HiddenContentEnabled, lab.Config.HiddenContentAdmin) = (true, true);
        Season Listed(int? number, string name, bool inLibrary = true)
        {
            var season = new Season { Id = Guid.NewGuid(), Name = name, SeriesId = lab.Show.Id, IndexNumber = number };
            if (inLibrary) lab.Library.Setup(l => l.GetItemById(season.Id)).Returns(season);
            return season;
        }

        Season[] seasons = [Listed(1, "Arrival"), Listed(2, "The Fall of X"), Listed(3, "The Return of X"), Listed(null, "X Dies")], gone = [Listed(4, "The End of X", inLibrary: false), Listed(null, "X Lives", inLibrary: false)];
        var started = new Episode { Id = Guid.NewGuid(), SeriesId = lab.Show.Id, SeasonId = seasons[2].Id, ParentIndexNumber = 3, IndexNumber = 1 };
        lab.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == lab.Show.Id && q.IsPlayed == null))).Returns([.. seasons, started]);
        lab.Marks.Setup(m => m.GetUserData(It.IsAny<User>(), started)).Returns(new UserItemData { Key = "watched", Played = true });
        var other = new Season { Id = Guid.NewGuid(), Name = "Of a show nobody guards", SeriesId = Guid.NewGuid(), IndexNumber = 2 };
        lab.Library.Setup(l => l.GetItemById(other.Id)).Returns(other);
        Season[] all = [.. seasons, .. gone, other];
        var reader = new User("other", "default", "default") { Id = Guid.NewGuid() };
        lab.Users.Setup(u => u.GetUserById(reader.Id)).Returns(reader);
        foreach (var user in new[] { Key(lab), reader.Id.ToString("N") })
        {
            lab.Plugin.Core.Manager.SaveUserConfiguration(user, File, new UserHiddenContent
            {
                Items = all.ToDictionary(season => season.Id.ToString("N"), season => new HiddenContentItem { ItemId = season.Id.ToString(), Type = "Season", Name = season.Name, SeriesId = season.SeriesId.ToString(), SeriesName = "Show", EpisodeNumber = season.IndexNumber })
            });
        }

        string[] names = [.. all.Select(season => season.Name)];
        Assert.Equal(names, Names(Read(lab)));
        lab.GuardShow();
        string[] shown = ["Arrival", "Season 2", "The Return of X", "", "Season 4", "", other.Name];
        var read = Read(lab);
        Assert.Equal(shown, Names(read));
        var guards = lab.Redactor.LoadRows(Key(lab), Controller(lab).HttpContext)!;
        Assert.Equal(guards.ShownSeasonName(seasons[1], lab.Show), shown[1]);
        Assert.Equal(shown, Names(lab.Bootstrap().UserSettings.HiddenContent!));
        var theirs = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(Controller(lab).GetUserHiddenContentForAdmin(reader.Id.ToString("N"))).Value).GetProperty("hiddenContent");
        Assert.Equal(shown, theirs.GetProperty("Items").EnumerateObject().Select(entry => entry.Value.GetProperty("Name").GetString()!));

        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), read));
        Assert.Equal(names, Stored(lab));
        lab.Config.SpoilerReplaceTitle = false;
        Assert.Equal(names, Names(Read(lab)));
    }

    // Its own page hides it with the name the guard gives it, and under the other spelling of its id.
    [Fact]
    public void ASeasonHiddenAnewBeforeItIsStartedKeepsItsStoredName()
    {
        using var lab = new Lab();
        lab.GuardShow();
        var season = new Season { Id = Guid.NewGuid(), Name = "The Fall of X", SeriesId = lab.Show.Id, IndexNumber = 2 };
        lab.Library.Setup(l => l.GetItemById(season.Id)).Returns(season);
        HiddenContentItem Listed(string name) => new() { ItemId = season.Id.ToString("N"), Type = "Season", Name = name, SeriesId = lab.Show.Id.ToString("N"), SeriesName = "Show", EpisodeNumber = 2 };
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, new UserHiddenContent { Items = { [season.Id.ToString()] = Listed(season.Name) } });
        var list = new UserHiddenContent { Items = { [season.Id.ToString("N")] = Listed("Season 2") } };
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), list));
        Assert.Equal([season.Name], Stored(lab));
        Assert.Equal(["Season 2"], Names(Read(lab)));
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)] // Jellyfin cannot say what was watched
    public void TheSeasonsOfManyGuardedSeriesAreNamedFromOneLookup(bool failing)
    {
        using var lab = new Lab();
        var (state, list) = (new UserSpoilerBlur(), new UserHiddenContent());
        foreach (var number in Enumerable.Range(1, 60))
        {
            var season = new Season { Id = Guid.NewGuid(), Name = "Secret " + number, SeriesId = Guid.NewGuid(), IndexNumber = 2 };
            lab.Library.Setup(l => l.GetItemById(season.Id)).Returns(season);
            state.Series[season.SeriesId.ToString("N")] = new();
            list.Items[season.Id.ToString("N")] = new HiddenContentItem { ItemId = season.Id.ToString(), Type = "Season", Name = season.Name, SeriesId = season.SeriesId.ToString(), EpisodeNumber = 2 };
        }

        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), "spoilerblur.json", state);
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, list);
        if (failing) lab.Progress.Failure = new InvalidOperationException("fixture: database is locked");
        Assert.All(Names(Read(lab)), name => Assert.Equal("Season 2", name));
        Assert.Single(lab.Progress.Reads);
    }

    // The list keeps the address of a poster at TMDB, which no answer of Jellyfin's or Seerr's gives while the film is guarded.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void TheStoredPosterOfAGuardedFilmIsLeftOutWhereGuardedFilmsHaveNoneAndKeptInTheFile(bool keepPosters)
    {
        using var lab = new Lab();
        (lab.Config.HiddenContentEnabled, lab.Config.HiddenContentAdmin, lab.Config.SpoilerKeepMoviePosters) = (true, true, keepPosters);
        HiddenContentItem Title(string number, string type) => new() { TmdbId = number, Type = type, Name = number, PosterPath = $"/{number}.jpg" };
        var stored = new UserHiddenContent { Items = { ["guarded"] = Title("900", "Movie"), ["other"] = Title("901", "Movie"), ["show"] = Title("900", "Series") } };
        var other = new User("other", "default", "default") { Id = Guid.NewGuid() };
        lab.Users.Setup(u => u.GetUserById(other.Id)).Returns(other);
        foreach (var user in new[] { Key(lab), other.Id.ToString("N") }) lab.Plugin.Core.Manager.SaveUserConfiguration(user, File, stored);
        string[] Posters(UserHiddenContent list) => [.. list.Items.Values.Select(entry => entry.PosterPath)];
        string[] all = ["/900.jpg", "/901.jpg", "/900.jpg"];
        Assert.Equal(all, Posters(Read(lab)));

        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), "spoilerblur.json", new UserSpoilerBlur { PendingTmdb = { ["movie:900"] = new() } });
        string[] shown = keepPosters ? all : ["", "/901.jpg", "/900.jpg"];
        var read = Read(lab);
        Assert.Equal(shown, Posters(read));
        Assert.Equal(shown, Posters(lab.Bootstrap().UserSettings.HiddenContent!));
        var theirs = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(Controller(lab).GetUserHiddenContentForAdmin(other.Id.ToString("N"))).Value).GetProperty("hiddenContent");
        Assert.Equal(shown, theirs.GetProperty("Items").EnumerateObject().Select(entry => entry.Value.GetProperty("PosterPath").GetString()!));

        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), read));
        Assert.Equal(all, Posters(lab.Plugin.Core.Manager.GetUserConfigurationStrict<UserHiddenContent>(Key(lab), File)));
    }

    // Nothing but its place in the list says which episode such an entry is of.
    [Fact]
    public void AnEpisodeStoredWithoutItsItemKeepsItsStoredName()
    {
        using var lab = new Lab();
        lab.GuardShow();
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, new UserHiddenContent { Items = { ["old"] = new() { Name = Title, Type = "Episode", TmdbId = "5551", SeriesId = lab.Show.Id.ToString("N"), SeasonNumber = 1, EpisodeNumber = 2 } } });
        var list = Read(lab);
        Assert.Equal(["Season 1, Episode 2"], Names(list));
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), list));
        Assert.Equal([Title], Stored(lab));
    }

    // A film that was hidden in Seerr has no item: its number and its kind say which it is, whatever the list calls the entry.
    [Fact]
    public void AGuardedFilmHiddenAnewKeepsItsStoredPosterAndNoOtherTitleIsGivenIt()
    {
        using var lab = new Lab();
        lab.Config.SpoilerKeepMoviePosters = false;
        HiddenContentItem Film(string number) => new() { TmdbId = number, Type = "Movie", Name = "Film " + number, PosterPath = $"/{number}.jpg" };
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, new UserHiddenContent { Items = { ["tmdb-900"] = Film("900"), ["tmdb-901"] = Film("901"), ["tmdb-902"] = Film("902") } });
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), "spoilerblur.json", new UserSpoilerBlur { PendingTmdb = { ["movie:900"] = new(), ["movie:901"] = new(), ["movie:902"] = new() } });

        var list = Read(lab);
        Assert.All(list.Items.Values, film => Assert.Empty(film.PosterPath));
        list.Items.Remove("tmdb-900");
        list.Items["tmdb-movie-900"] = new() { TmdbId = "900", Type = "movie", Name = "Film 900" };
        list.Items["tmdb-901"].Type = "Series";
        // A film of the library that is hidden anew, with the number of one that was hidden in Seerr.
        list.Items["tmdb-902"].ItemId = Guid.NewGuid().ToString("N");
        Assert.IsType<OkObjectResult>(Controller(lab).SaveUserHiddenContent(Key(lab), list));

        var stored = lab.Plugin.Core.Manager.GetUserConfigurationStrict<UserHiddenContent>(Key(lab), File).Items;
        Assert.Equal(("/900.jpg", "", ""), (stored["tmdb-movie-900"].PosterPath, stored["tmdb-901"].PosterPath, stored["tmdb-902"].PosterPath));
        Assert.Equal(list.Items["tmdb-902"].ItemId, stored["tmdb-902"].ItemId);
    }

    // The list is read on every page load: it asks about the episodes it names, not for every episode of each series.
    [Theory]
    [InlineData(false)]
    [InlineData(true)] // the episode's own place in the series can show its title
    public void AListOverManyGuardedSeriesIsNamedFromOneLookup(bool advanced)
    {
        using var lab = new Lab();
        (lab.Config.SpoilerAdvancedMode, lab.Config.SpoilerNextEpisodeStripTitle, lab.Config.SpoilerCurrentSeasonStripTitle) = (advanced, false, true);
        var (state, list, expected) = (new UserSpoilerBlur(), new UserHiddenContent(), new List<string>());
        foreach (var number in Enumerable.Range(1, 60))
        {
            var series = new Series { Id = Guid.NewGuid(), Name = "Series " + number };
            lab.Library.Setup(l => l.GetItemById(series.Id)).Returns(series);
            state.Series[series.Id.ToString("N")] = new();
            foreach (var watched in new[] { true, false })
            {
                var episode = new Episode { Id = Guid.NewGuid(), SeriesId = series.Id, Name = $"Title {number}{watched}", ParentIndexNumber = 1, IndexNumber = watched ? 1 : 2 };
                lab.Library.Setup(l => l.GetItemById(episode.Id)).Returns(episode);
                if (watched) lab.Seen.Add(episode);
                // The first unwatched episode of a series is its next one.
                else lab.Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == series.Id && q.IsPlayed == false))).Returns([episode]);
                list.Items[episode.Id.ToString("N")] = new HiddenContentItem { ItemId = episode.Id.ToString(), Type = "Episode", Name = episode.Name, SeriesId = series.Id.ToString(), SeasonNumber = 1, EpisodeNumber = episode.IndexNumber };
                expected.Add(watched || advanced ? episode.Name : "Season 1, Episode 2");
            }
        }

        // One listed under a series it is not in, and one that is gone.
        foreach (var id in new[] { lab.Watched.Id, Guid.NewGuid() })
        {
            list.Items[id.ToString("N")] = new HiddenContentItem { ItemId = id.ToString(), Type = "Episode", Name = "Secret", SeriesId = state.Series.Keys.First(), SeasonNumber = 1, EpisodeNumber = 9 };
            expected.Add("Season 1, Episode 9");
        }

        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), "spoilerblur.json", state);
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), File, list);
        Assert.Equal(expected, Names(Read(lab)));
        Assert.Equal(advanced ? 1 : 0, lab.Progress.Reads.Count);
        Assert.Equal(advanced ? 1 : 0, lab.Progress.LimitReads);
        Assert.Single(lab.Progress.EpisodeReads);

        lab.Library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Throws(new InvalidOperationException("fixture: database is locked"));
        lab.Plugin.Core.Manager.SaveUserConfiguration(Key(lab), "spoilerblur.json", state);
        Assert.All(Names(Read(lab)), name => Assert.StartsWith("Season 1, Episode ", name));
    }
}
