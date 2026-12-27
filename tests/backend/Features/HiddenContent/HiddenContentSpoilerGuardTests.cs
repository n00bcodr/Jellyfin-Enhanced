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
