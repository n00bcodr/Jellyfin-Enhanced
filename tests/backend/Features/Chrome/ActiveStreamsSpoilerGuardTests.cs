using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Data.Enums;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Chrome;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Entities;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Chrome;

/// <summary>
/// JE's Active Streams list names what each session is playing. A caller who guards a series gets an unwatched
/// episode of it named as Jellyfin's own session list names it for them ("Season N, Episode M").
/// </summary>
[Collection("Plugin singleton")]
public class ActiveStreamsSpoilerGuardTests
{
    /// <summary>A guarded or unguarded show with a watched and an unwatched episode, for an administrator.</summary>
    internal sealed class Lab : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Viewer { get; } = new("admin", "default", "default") { Id = Guid.NewGuid() };
        public Mock<ILibraryManager> Library { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<ISessionManager> Sessions { get; } = new();
        public Series Show { get; } = new() { Id = Guid.NewGuid(), Name = "Show" };
        public Episode Watched { get; }
        public Episode Unwatched { get; }

        /// <summary>The episodes the viewer has watched.</summary>
        public List<Episode> Seen { get; }
        public PluginConfiguration Config => Plugin.Plugin.Configuration;
        public SpoilerSeerrRedactor Redactor { get; }
        public SeriesProgressFake Progress { get; }

        /// <summary>What the viewer has watched, as the seasons go by it.</summary>
        public Mock<IUserDataManager> Marks { get; } = new();

        public Lab()
        {
            Config.ActiveStreamsEnabled = true;
            Config.SpoilerBlurEnabled = true;
            Users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            Watched = Episode(1, "Pilot");
            Unwatched = Episode(2, "The one where the hero dies");
            foreach (var item in new BaseItem[] { Show, Watched, Unwatched })
                Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            Library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns((InternalItemsQuery q) => q.ItemIds.ToList());
            // The viewer has seen the pilot and not the second episode.
            Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ParentId == Show.Id && q.IsPlayed == null))).Returns([Watched, Unwatched]);
            Seen = [Watched];
            Library.Setup(l => l.GetItemIds(It.Is<InternalItemsQuery>(q => q.IsPlayed == true))).Returns((InternalItemsQuery q) => Seen.Select(e => e.Id).Intersect(q.ItemIds).ToList());
            // Or it is asked about listed episodes.
            Library.Setup(l => l.GetItemList(It.Is<InternalItemsQuery>(q => q.ItemIds.Length > 0))).Returns((InternalItemsQuery q) =>
                q.ItemIds.Select(id => Library.Object.GetItemById(id)).OfType<Episode>().ToList<BaseItem>());
            // Two other devices are playing the two episodes.
            Sessions.SetupGet(s => s.Sessions).Returns(new[] { Playing(Watched), Playing(Unwatched) });

            var identities = new RequestIdentityService(Sessions.Object, Users.Object,
                new SpoilerIdentityService(Users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, Library.Object, Plugin.Core.Logger, identities);
            Redactor = new SpoilerSeerrRedactor(resolver, Library.Object, Users.Object, Marks.Object,
                SeriesProgressFake.Service(Library.Object, Users.Object, Marks.Object, Plugin.Core.Logger, out var progress));
            Progress = progress;
        }

        private Episode Episode(int number, string name) => new()
        {
            Id = Guid.NewGuid(), Name = name, SeriesId = Show.Id, SeriesName = Show.Name, ParentIndexNumber = 1, IndexNumber = number
        };

        private SessionInfo Playing(Episode episode) => new(Sessions.Object, NullLogger.Instance)
        {
            UserId = Guid.NewGuid(),
            UserName = "someone",
            NowPlayingItem = new BaseItemDto
            {
                Id = episode.Id, Type = BaseItemKind.Episode, Name = episode.Name, SeriesId = Show.Id, SeriesName = Show.Name,
                ParentIndexNumber = episode.ParentIndexNumber, IndexNumber = episode.IndexNumber
            }
        };

        /// <summary>Someone plays on into the second file of the unwatched episode, or of the pilot.</summary>
        public void PlaySecondFiles()
        {
            var parts = new[] { Watched, Unwatched }.Select(episode =>
            {
                var part = new Video { Id = Guid.NewGuid(), OwnerId = episode.Id, Name = episode.Name + " - part2", Path = "/media/" + episode.Name + " - part2.mkv" };
                episode.AdditionalParts = [part.Path];
                Library.Setup(l => l.GetItemById(part.Id)).Returns(part);
                return new SessionInfo(Sessions.Object, NullLogger.Instance)
                {
                    UserId = Guid.NewGuid(), UserName = "someone", NowPlayingItem = new BaseItemDto { Id = part.Id, Type = BaseItemKind.Video, Name = part.Name }
                };
            }).ToArray();
            Sessions.SetupGet(s => s.Sessions).Returns(parts);
        }

        /// <summary>
        /// Someone plays a new episode since before Jellyfin had read it in: it is named by its file, in a season folder
        /// of the show. The session keeps the item without a series and numbers for as long as it plays.
        /// </summary>
        public Episode PlayUnread()
        {
            var season = new Season { Id = Guid.NewGuid(), ParentId = Show.Id };
            var arrived = new Episode { Id = Guid.NewGuid(), ParentId = season.Id, Name = "Show S01E03 The hero dies" };
            foreach (var item in new BaseItem[] { season, arrived }) Library.Setup(l => l.GetItemById(item.Id)).Returns(item);
            Sessions.SetupGet(s => s.Sessions).Returns([new SessionInfo(Sessions.Object, NullLogger.Instance)
            {
                UserId = Guid.NewGuid(), UserName = "someone", NowPlayingItem = new BaseItemDto { Id = arrived.Id, Type = BaseItemKind.Episode, Name = arrived.Name, SeriesId = Guid.Empty }
            }]);
            return arrived;
        }

        /// <summary>Someone plays the series' trailer, someone else a scene cut from the unwatched episode.</summary>
        public void PlayExtras()
            => Sessions.SetupGet(s => s.Sessions).Returns(new[] { (new Trailer(), Show.Id, ExtraType.Trailer), (new Video(), Unwatched.Id, ExtraType.DeletedScene) }.Select(row =>
            {
                var (extra, owner, kind) = row;
                (extra.Id, extra.OwnerId, extra.ExtraType, extra.Name) = (Guid.NewGuid(), owner, kind, "The hero dies");
                Library.Setup(l => l.GetItemById(extra.Id)).Returns(extra);
                return new SessionInfo(Sessions.Object, NullLogger.Instance)
                {
                    UserId = Guid.NewGuid(), UserName = "someone", NowPlayingItem = new BaseItemDto { Id = extra.Id, Type = extra.GetBaseItemKind(), Name = extra.Name }
                };
            }).ToArray());

        public void GuardShow()
        {
            var state = new UserSpoilerBlur();
            state.Series[Show.Id.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        /// <summary>GET /JellyfinEnhanced/active-streams/sessions as the administrator: the names of what is playing.</summary>
        public List<string?> Names() => Playing(item => item.GetProperty("Name").GetString());

        /// <summary>One thing of each item in that list.</summary>
        public List<string?> Playing(Func<JsonElement, string?> read)
        {
            var controller = (JeChromeController)ApiAssetTests.Controller(typeof(JeChromeController), Plugin.Core,
                Users.Object, Plugin.Core.Manager, Sessions.Object, Redactor);
            controller.HttpContext.User = new ClaimsPrincipal(new ClaimsIdentity([
                new Claim("Jellyfin-UserId", Viewer.Id.ToString()), new Claim(ClaimTypes.Role, "Administrator")], "test"));
            var body = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(controller.GetActiveSessions()).Value);
            return body.EnumerateArray().Select(s => read(s.GetProperty("NowPlayingItem"))).ToList();
        }

        /// <summary>The same list as the bootstrap payload carries it.</summary>
        public List<string?> BootstrapNames()
            => JsonSerializer.SerializeToElement(Bootstrap().Prefetched!.ActiveStreamSessions).EnumerateArray()
                .Select(s => s.GetProperty("NowPlayingItem").GetProperty("Name").GetString()).ToList();

        /// <summary>The bootstrap payload for the administrator.</summary>
        public Jellyfin.Plugin.JellyfinEnhanced.Transport.BootstrapResponse Bootstrap()
        {
            var maintenance = new Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance.MaintenanceModeService(Users.Object, Sessions.Object, Plugin.Core.Paths.Object, Plugin.Core.Logger);
            var controller = ApiAssetTests.Controller(Plugin.Core, maintenance, Plugin.Core.Manager, Users.Object, Sessions.Object, Library.Object, Redactor);
            controller.HttpContext.User = global::JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Viewer.Id, true);
            return Assert.IsType<Jellyfin.Plugin.JellyfinEnhanced.Transport.BootstrapResponse>(Assert.IsType<JsonResult>(controller.GetBootstrap()).Value);
        }

        public void Dispose()
        {
            SpoilerUserResolver.InvalidateUser(Viewer.Id.ToString("N"));
            Plugin.Dispose();
        }
    }

    [Fact]
    public void AGuardedSeriesKeepsItsUnwatchedEpisodeTitleOutOfTheList()
    {
        using var lab = new Lab();
        lab.GuardShow();
        Assert.Equal(["Pilot", "Season 1, Episode 2"], lab.Names());
        Assert.Equal(["Pilot", "Season 1, Episode 2"], lab.BootstrapNames());
    }

    [Fact]
    public void TheSecondFileOfAGuardedEpisodeKeepsTheTitleItsFileNameCarriesOutOfTheList()
    {
        using var lab = new Lab();
        lab.PlaySecondFiles();
        Assert.Equal(["Pilot - part2", "The one where the hero dies - part2"], lab.Names());
        lab.GuardShow();
        Assert.Equal(["Pilot - part2", "Part 2"], lab.Names());
        Assert.Equal(["Pilot - part2", "Part 2"], lab.BootstrapNames());
        // A file whose title cannot be looked up is not named, and the list still comes.
        lab.Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.Equal(["Part", "Part"], lab.Names());
    }

    [Fact]
    public void AnEpisodeStartedBeforeJellyfinHasReadItInKeepsItsFileNameOutOfTheList()
    {
        using var lab = new Lab();
        var arrived = lab.PlayUnread();
        Assert.Equal([arrived.Name], lab.Names());
        lab.GuardShow();
        Assert.Equal([string.Empty], lab.Names());
        Assert.Equal([string.Empty], lab.BootstrapNames());
        lab.Library.Setup(l => l.GetItemById(arrived.Id)).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.Equal([string.Empty], lab.Names());
        // Another show's new episode keeps its name.
        lab.Library.Setup(l => l.GetItemById(arrived.Id)).Returns(new Episode { Id = arrived.Id, ParentId = Guid.NewGuid(), Name = arrived.Name });
        Assert.Equal([arrived.Name], lab.Names());
    }

    [Fact]
    public void AnExtraOfAGuardedSeriesIsListedByItsKind()
    {
        using var lab = new Lab();
        lab.PlayExtras();
        Assert.Equal(["The hero dies", "The hero dies"], lab.Names());
        lab.GuardShow();
        Assert.Equal(["Trailer", "Deleted Scene"], lab.Names());
        Assert.Equal(["Trailer", "Deleted Scene"], lab.BootstrapNames());
    }

    // The page asks for a picture by the version in this list, and a browser keeps what it got for a year without a question.
    [Fact]
    public void ThePicturesOfAGuardedTitleHaveOtherVersionsInTheList()
    {
        using var lab = new Lab();
        var film = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid(), Name = "Film" };
        lab.Library.Setup(l => l.GetItemById(film.Id)).Returns(film);
        lab.Sessions.SetupGet(s => s.Sessions).Returns(new[] { (film.Id, BaseItemKind.Movie, (Guid?)null), (lab.Unwatched.Id, BaseItemKind.Episode, lab.Show.Id) }.Select(row => new SessionInfo(lab.Sessions.Object, NullLogger.Instance)
        {
            UserId = Guid.NewGuid(), UserName = "someone",
            NowPlayingItem = new BaseItemDto { Id = row.Item1, Type = row.Item2, SeriesId = row.Item3, ImageTags = new() { [ImageType.Primary] = "0a" }, SeriesPrimaryImageTag = row.Item3 == null ? null : "0b" }
        }).ToArray());
        List<string?> Own() => lab.Playing(item => item.GetProperty("ImageTags").GetProperty("Primary").GetString());

        Assert.Equal(["0a", "0a"], Own());
        lab.GuardShow();
        var guarded = Own();
        Assert.Equal((true, false), (guarded[0] == "0a", guarded[1] == "0a"));
        var state = new UserSpoilerBlur { Movies = { [film.Id.ToString("N")] = new() } };
        lab.Plugin.Core.Manager.SaveUserConfiguration(lab.Viewer.Id.ToString("N"), "spoilerblur.json", state);
        Assert.Equal((false, true), (Own()[0] == "0a", Own()[1] == "0a"));
        Assert.Equal(["0a", "0a"], Own().Concat(guarded).Where(tag => tag != "0a").Select(ImageTagDecoration.StripAll));
        // A series' own poster is never covered.
        Assert.Equal([null, "0b"], lab.Playing(item => item.GetProperty("SeriesPrimaryImageTag").GetString()));
        // One that cannot be looked up counts as guarded, and the list still comes.
        lab.Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Throws(new InvalidOperationException("fixture: database is locked"));
        Assert.DoesNotContain("0a", Own());
    }

    [Fact]
    public void AnAdministratorWhoGuardsNothingSeesTheListUnchanged()
    {
        using var lab = new Lab();
        Assert.Equal(["Pilot", "The one where the hero dies"], lab.Names());
        Assert.Equal(["Pilot", "The one where the hero dies"], lab.BootstrapNames());
        // Spoiler Guard off for the server: unchanged whatever the user saved.
        lab.GuardShow();
        lab.Config.SpoilerBlurEnabled = false;
        Assert.Equal(["Pilot", "The one where the hero dies"], lab.Names());
    }
}
