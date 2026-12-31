using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Routing;
using Moq;

namespace JE.Tests.Features.SpoilerGuard;

// #1156: the metadata editor loads a guarded title through the stripped item
// response, so saving it used to write the blanks and placeholders over the
// stored values. The filter now restores what the poster only saw stripped.
[Collection("Plugin singleton")]
public class PrivacySpoilerItemUpdateTests
{
    private sealed class Fixture : IDisposable
    {
        public ApiPluginFixture Plugin { get; } = new();
        public User Viewer { get; } = new("viewer", "default", "default") { Id = Guid.NewGuid() };
        /// <summary>Another administrator, who guards nothing.</summary>
        public User Other { get; } = new("other", "default", "default") { Id = Guid.NewGuid() };
        /// <summary>Who sends the request: the viewer, unless a test says otherwise.</summary>
        public User? Sender { get; set; }
        /// <summary>Only an administrator may save an item.</summary>
        public bool Admin { get; init; } = true;
        /// <summary>The stored item's own ids, which Jellyfin puts into the answer as they are.</summary>
        public Dictionary<string, string> Ids { get; } = new() { ["Tmdb"] = "42" };
        /// <summary>The episode that the item is a deleted scene of, when it is a video.</summary>
        public Guid Owner { get; } = Guid.NewGuid();
        public Guid Series { get; } = Guid.NewGuid();
        public Guid ItemId { get; } = Guid.NewGuid();
        public bool Played { get; set; }
        public bool DtoFails { get; set; }
        public bool Bare { get; set; }
        public bool NoDate { get; set; }
        /// <summary>The stored description.</summary>
        public string Plot { get; init; } = "Secret plot";
        /// <summary>Jellyfin sends the item without its watched state.</summary>
        public bool WithoutUserData { get; set; }
        /// <summary>The season Jellyfin names on the episode.</summary>
        public Guid? SeasonId { get; set; }
        public BaseItemKind Kind { get; set; } = BaseItemKind.Episode;
        public BaseItemPerson[]? Cast { get; set; }
        public bool Numbered { get; init; } = true;
        public int ActionCalls { get; private set; }
        /// <summary>How often the whole title was put together for the check.</summary>
        public int DtosBuilt { get; private set; }
        public IActionResult? Refused { get; private set; }
        /// <summary>Another version of the film, watched by the viewer.</summary>
        public MediaBrowser.Controller.Entities.Movies.Movie WatchedVersion()
        {
            var version = new MediaBrowser.Controller.Entities.Movies.Movie { Id = Guid.NewGuid(), PrimaryVersionId = ItemId, OwnerId = ItemId };
            library.Setup(l => l.GetItemById(version.Id)).Returns(version);
            library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns([ItemId, version.Id]);
            library.Setup(l => l.GetItemIdsWithAlternateVersions(It.IsAny<IReadOnlyList<Guid>>())).Returns(new HashSet<Guid> { ItemId });
            library.Setup(l => l.GetLocalAlternateVersionIds(It.IsAny<Video>())).Returns([version.Id]);
            data.Setup(d => d.GetUserData(Viewer, version)).Returns(new UserItemData { Key = "version", Played = true });
            return version;
        }

        /// <summary>The season <paramref name="id"/> of the series gets an episode that the viewer has watched.</summary>
        public void WatchSeason(Guid id)
        {
            BaseItem.LibraryManager = library.Object;
            BaseItem.ConfigurationManager = Mock.Of<MediaBrowser.Controller.Configuration.IServerConfigurationManager>(c => c.Configuration == new MediaBrowser.Model.Configuration.ServerConfiguration());
            var watched = new Episode { Id = Guid.NewGuid(), SeriesId = Series, SeasonId = id, ParentIndexNumber = 3, IndexNumber = 1 };
            library.Setup(l => l.GetItemById(Series)).Returns(new Series { Id = Series, PresentationUniqueKey = "show" });
            library.Setup(l => l.GetItemById(id)).Returns(new Season { Id = id, SeriesId = Series, IndexNumber = 3 });
            library.Setup(l => l.GetItemList(It.IsAny<InternalItemsQuery>())).Returns([watched]);
            library.Setup(l => l.Sort(It.IsAny<IEnumerable<BaseItem>>(), It.IsAny<User>(), It.IsAny<IEnumerable<ItemSortBy>>(), It.IsAny<Jellyfin.Database.Implementations.Enums.SortOrder>()))
                .Returns((IEnumerable<BaseItem> items, User _, IEnumerable<ItemSortBy> _, Jellyfin.Database.Implementations.Enums.SortOrder _) => items);
            data.Setup(d => d.GetUserData(Viewer, watched)).Returns(new UserItemData { Key = "watched", Played = true });
            data.Raise(d => d.UserDataSaved += null, data.Object, new UserDataSaveEventArgs { UserId = Viewer.Id, Item = watched });
        }

        private readonly ILibraryManager? previousLibrary = BaseItem.LibraryManager;
        private readonly MediaBrowser.Controller.Configuration.IServerConfigurationManager? previousConfiguration = BaseItem.ConfigurationManager;
        private readonly Mock<ILibraryManager> library = new();
        private readonly Mock<IUserDataManager> data = new();
        private readonly Mock<IUserManager> users = new();
        private readonly SpoilerNextUnwatchedService next;
        public SpoilerNextUnwatchedService Next => next;
        public SeriesProgressFake Progress { get; }
        private readonly SpoilerFieldStripFilter filter;

        public Fixture()
        {
            Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            users.Setup(u => u.GetUserById(Other.Id)).Returns(Other);
            library.Setup(l => l.GetItemById(Owner)).Returns(new Episode { Id = Owner, SeriesId = Series });
            data.Setup(d => d.GetUserData(Viewer, It.Is<BaseItem>(i => i.Id == Owner))).Returns(() => new UserItemData { Key = "owner", Played = Played });
            library.Setup(l => l.GetItemById(ItemId)).Returns(() =>
            {
                BaseItem item = Kind switch
                {
                    BaseItemKind.Movie => new MediaBrowser.Controller.Entities.Movies.Movie { Id = ItemId },
                    BaseItemKind.Series => new MediaBrowser.Controller.Entities.TV.Series { Id = ItemId },
                    BaseItemKind.Season => new Season { Id = ItemId, SeriesId = Series, IndexNumber = 3 },
                    BaseItemKind.Video => new Video { Id = ItemId, OwnerId = Owner, ExtraType = MediaBrowser.Model.Entities.ExtraType.DeletedScene },
                    _ => new Episode { Id = ItemId, SeriesId = Series },
                };
                (item.Name, item.Overview) = (Stored().Name, Stored().Overview);
                return item;
            });
            data.Setup(d => d.GetUserData(Viewer, It.Is<BaseItem>(i => i.Id == ItemId))).Returns(() => new UserItemData { Key = "k", Played = Played });
            var dtos = new Mock<IDtoService>();
            dtos.Setup(d => d.GetBaseItemDto(It.IsAny<BaseItem>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(() => { DtosBuilt++; return DtoFails ? throw new InvalidOperationException("boom") : Stored(); });
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object,
                new SpoilerIdentityService(users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, library.Object, Plugin.Core.Logger, identities);
            next = SeriesProgressFake.Service(library.Object, users.Object, data.Object, Plugin.Core.Logger, out var progress);
            Progress = progress;
            filter = new SpoilerFieldStripFilter(resolver, library.Object, users.Object, data.Object, next, new UserIdentityCache(users.Object), dtos.Object);
            var state = new UserSpoilerBlur();
            state.Series[Series.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        /// <summary>The episode as stored: every field the strip touches has a real value.</summary>
        public BaseItemDto Stored() => new()
        {
            Id = ItemId, SeriesId = Kind is BaseItemKind.Episode or BaseItemKind.Season ? Series : null, Type = Kind,
            Name = "The Secret Ending", OriginalTitle = "Original secret", ForcedSortName = "Secret sort",
            Overview = Plot, Taglines = Bare ? [] : ["Secret tagline"], Tags = Bare ? [] : ["Secret tag", "Another"],
            CommunityRating = 9.1f, CriticRating = 88, CustomRating = "Custom",
            SeasonId = SeasonId, SeasonName = SeasonId == null ? null : "Season 2: The Fall of X",
            Chapters = Kind == BaseItemKind.Movie ? [new MediaBrowser.Model.Entities.ChapterInfo { Name = "Secret scene" }] : null,
            PremiereDate = NoDate ? null : new DateTime(2005, 12, 25, 0, 0, 0, DateTimeKind.Utc),
            ParentIndexNumber = Numbered && Kind != BaseItemKind.Season ? 2 : null, IndexNumber = Numbered ? 3 : null,
            UserData = WithoutUserData ? null : new UserItemDataDto { Key = "k", Played = Played },
            ProviderIds = Ids,
            People = Cast?.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type }).ToArray() ??
            [
                new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead", Role = "The Hero", Type = PersonKind.Actor },
                new BaseItemPerson { Id = Guid.Parse("22222222222222222222222222222222"), Name = "Guest", Role = "The Villain", Type = PersonKind.GuestStar },
            ],
        };

        /// <summary>The item exactly as this user's client receives it, by running the real GET path.</summary>
        public async Task<BaseItemDto> Shown()
        {
            var dto = Stored();
            await Run("UserLibrary", "GetItem", new Dictionary<string, object?>(), dto);
            return dto;
        }

        /// <summary>What the web editor posts back after loading the stripped item and changing nothing, with the ids of the item as it is sent now.</summary>
        public async Task<BaseItemDto> Untouched() => new()
        {
            ProviderIds = (await Shown()).ProviderIds,
            Name = "Season 2, Episode 3", OriginalTitle = "", ForcedSortName = "", Overview = "Spoiler Guard activated",
            Tags = [], CommunityRating = null, CriticRating = null, CustomRating = "", PremiereDate = null,
            People = [new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead", Role = null, Type = PersonKind.Actor }],
        };

        /// <summary>The viewer guards the film, or the show the item belongs to.</summary>
        public void Guard()
        {
            var state = new UserSpoilerBlur();
            if (Kind == BaseItemKind.Movie) state.Movies[ItemId.ToString("N")] = new();
            else state.Series[(Kind == BaseItemKind.Series ? ItemId : Series).ToString("N")] = new();
            Keep(state);
        }

        /// <summary>What becomes of the guard, or of the server, while a form is open.</summary>
        public void Lift(string how)
        {
            var other = new UserSpoilerBlur();
            other.Series[Guid.NewGuid().ToString("N")] = new();
            if (how == "watched") Played = true;
            if (how == "guards nothing") Keep(new UserSpoilerBlur());
            if (how == "guards another show") Keep(other);
            if (how == "switched off") Plugin.Plugin.Configuration.SpoilerBlurEnabled = false;
            if (how == "another text") Plugin.Plugin.Configuration.SpoilerOverviewPlaceholder = "Nothing to see";
            if (how == "another person saves") Sender = Other;
        }

        private void Keep(UserSpoilerBlur state)
        {
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
            SpoilerUserResolver.InvalidateUser(Viewer.Id.ToString("N"));
        }

        /// <summary>Protects this item itself (a movie or a series) instead of the episode's series.</summary>
        public void GuardItemItself()
        {
            var state = new UserSpoilerBlur();
            if (Kind == BaseItemKind.Movie) state.Movies[ItemId.ToString("N")] = new();
            else state.Series[ItemId.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
            SpoilerUserResolver.InvalidateUser(Viewer.Id.ToString("N"));
        }

        /// <summary>Runs the filter on POST /Items/{itemId} with the given body and returns it after the filter.</summary>
        public async Task<BaseItemDto> Save(BaseItemDto body)
        {
            var args = new Dictionary<string, object?> { ["itemId"] = ItemId, ["request"] = body };
            await Run("ItemUpdate", "UpdateItem", args, null);
            return (BaseItemDto)args["request"]!;
        }

        public void AssertRefused()
        {
            Assert.Equal(0, ActionCalls);
            Assert.Equal(StatusCodes.Status409Conflict, Assert.IsType<ObjectResult>(Refused).StatusCode);
        }

        /// <summary>Runs the filter around any action, with its arguments and its answer.</summary>
        public async Task Run(string controller, string action, Dictionary<string, object?> args, object? result)
        {
            var http = new DefaultHttpContext();
            http.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", (Sender ?? Viewer).Id.ToString()), new Claim(ClaimTypes.Role, Admin ? "Administrator" : "User")], "Test"));
            var descriptor = new ActionDescriptor { RouteValues = new Dictionary<string, string?> { ["controller"] = controller, ["action"] = action } };
            var context = new ActionContext(http, new RouteData(), descriptor, new ModelStateDictionary());
            var executing = new ActionExecutingContext(context, [], args, this);
            ActionCalls = 0;
            await filter.OnActionExecutionAsync(executing, () =>
            {
                ActionCalls++;
                return Task.FromResult(new ActionExecutedContext(context, [], this) { Result = result == null ? new NoContentResult() : new ObjectResult(result) });
            });
            Refused = executing.Result;
        }

        public void Dispose() { (BaseItem.LibraryManager, BaseItem.ConfigurationManager) = (previousLibrary!, previousConfiguration!); next.Dispose(); SpoilerUserResolver.InvalidateUser(Viewer.Id.ToString("N")); Plugin.Dispose(); }
    }

    [Fact]
    public async Task UntouchedSaveOfAGuardedEpisodeKeepsEveryStoredValue()
    {
        using var f = new Fixture();
        var saved = await f.Save(await f.Untouched());
        Assert.Equal("The Secret Ending", saved.Name);
        Assert.Equal("Original secret", saved.OriginalTitle);
        Assert.Equal("Secret sort", saved.ForcedSortName);
        Assert.Equal("Secret plot", saved.Overview);
        Assert.Equal(["Secret tagline"], saved.Taglines);
        Assert.Equal(["Secret tag", "Another"], saved.Tags);
        Assert.Equal(9.1f, saved.CommunityRating);
        Assert.Equal(88, saved.CriticRating);
        Assert.Equal("Custom", saved.CustomRating);
        Assert.Equal(new DateTime(2005, 12, 25, 0, 0, 0, DateTimeKind.Utc), saved.PremiereDate);
        Assert.Equal(["The Hero", "The Villain"], saved.People.Select(p => p.Role));
    }

    [Fact]
    public async Task FieldsThePosterChangedAreKeptAndHiddenListEntriesAreAddedBack()
    {
        using var f = new Fixture();
        var body = await f.Untouched();
        body.CommunityRating = 7.5f;
        body.Overview = "A new overview";
        body.Name = "Renamed";
        body.Tags = ["Mine"];
        body.People = [.. body.People, new BaseItemPerson { Name = "Added", Role = "Cameo", Type = PersonKind.Actor }];
        var saved = await f.Save(body);
        Assert.Equal(7.5f, saved.CommunityRating);
        Assert.Equal("A new overview", saved.Overview);
        Assert.Equal("Renamed", saved.Name);
        Assert.Equal(88, saved.CriticRating);
        Assert.Equal(["Secret tag", "Another", "Mine"], saved.Tags);
        Assert.Equal(["Lead:The Hero", "Guest:The Villain", "Added:Cameo"], saved.People.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task VisibleEntriesThePosterRemovedStayRemoved()
    {
        using var f = new Fixture();
        var body = await f.Untouched();
        body.People = [];
        var saved = await f.Save(body);
        // Lead was visible and deleted on purpose; only the hidden guest comes back.
        Assert.Equal(["Guest"], saved.People.Select(p => p.Name));
    }

    [Fact]
    public async Task AnEditorOpenedBeforeTheEpisodeWasWatchedStillKeepsEveryStoredValue()
    {
        // Loaded stripped while unwatched, saved after it was watched.
        using (var f = new Fixture())
        {
            var body = await f.Untouched();
            f.Played = true;
            var saved = await f.Save(body);
            Assert.Equal("The Secret Ending", saved.Name);
            Assert.Equal("Secret plot", saved.Overview);
            Assert.Equal(9.1f, saved.CommunityRating);
            Assert.Equal(["Secret tag", "Another"], saved.Tags);
            Assert.Equal(["Lead:The Hero", "Guest:The Villain"], saved.People.Select(p => p.Name + ":" + p.Role));
            Assert.Equal(1, f.ActionCalls);
        }
        using (var f = new Fixture())
        {
            f.Plugin.Plugin.Configuration.SpoilerBlurEnabled = false;
            var saved = await f.Save(await f.Untouched());
            Assert.Equal("Spoiler Guard activated", saved.Overview);
            Assert.Null(saved.CriticRating);
        }
    }

    [Fact]
    public async Task EditsFromAnEditorThatShowedTheRealValuesAreSaved()
    {
        using var f = new Fixture();
        f.Played = true;
        var body = f.Stored();
        body.CommunityRating = 6.5f;
        body.Tags = ["Secret tag", "New"];
        body.Overview = "Better plot";
        body.People = [.. body.People.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role + " (edited)", Type = p.Type })];
        var saved = await f.Save(body);
        Assert.Equal(6.5f, saved.CommunityRating);
        Assert.Equal("Better plot", saved.Overview);
        Assert.Equal(["Secret tag", "New"], saved.Tags);
        Assert.Equal(["Lead:The Hero (edited)", "Guest:The Villain (edited)"], saved.People.Select(p => p.Name + ":" + p.Role));
    }

    [Theory]
    [InlineData(PersonKind.Actor, "Walter", PersonKind.Writer, null, 0, "X/Writer/")]
    [InlineData(PersonKind.Director, null, PersonKind.Actor, "Walter", 0, "X/Actor/Walter")]
    [InlineData(PersonKind.Actor, "Walter", PersonKind.Writer, null, 1, "X/Actor/Walter")]
    public async Task DeletingOneOfAPersonsDifferentCreditsKeepsTheRightOne(PersonKind firstKind, string? firstRole, PersonKind secondKind, string? secondRole, int deleted, string expected)
    {
        using var f = new Fixture();
        var x = Guid.Parse("44444444444444444444444444444444");
        f.Cast =
        [
            new BaseItemPerson { Id = x, Name = "X", Role = firstRole, Type = firstKind },
            new BaseItemPerson { Id = x, Name = "X", Role = secondRole, Type = secondKind },
        ];
        var shown = await f.Shown();
        var body = await f.Untouched();
        body.People = [.. shown.People.Where((p, i) => i != deleted).Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })];
        var saved = await f.Save(body);
        Assert.Equal([expected], saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    [Fact]
    public async Task TitleOutsideTheUsersSpoilerListSavesExactlyWhatWasSent()
    {
        using var f = new Fixture();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.Viewer.Id.ToString("N"), "spoilerblur.json", new UserSpoilerBlur { Movies = { [Guid.NewGuid().ToString("N")] = new() } });
        SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        var body = await f.Untouched();
        body.Overview = "Edited plot";
        var saved = await f.Save(body);
        Assert.Equal(("Season 2, Episode 3", "Edited plot", 1), (saved.Name, saved.Overview, f.ActionCalls));
        Assert.Null(saved.CommunityRating);
        Assert.Empty(saved.Tags);

        // With the placeholder as the description, the form never showed the real values: nothing of it is stored.
        await f.Save(await f.Untouched());
        f.AssertRefused();
    }

    // Putting a title together reads its people, genres and streams one by one: a save that no guard touches does without.
    [Theory]
    [InlineData(BaseItemKind.Episode, false)]
    [InlineData(BaseItemKind.Episode, true)]
    [InlineData(BaseItemKind.Season, true)]
    [InlineData(BaseItemKind.Movie, true)]
    [InlineData(BaseItemKind.Series, true)]
    public async Task ASaveOfATitleThePosterDoesNotGuardBuildsNoDtoAndStillKeepsThePlaceholderOut(BaseItemKind kind, bool guardsAnother)
    {
        using var f = new Fixture { Kind = kind };
        var state = new UserSpoilerBlur();
        if (guardsAnother) (state.Series[Guid.NewGuid().ToString("N")], state.Movies[Guid.NewGuid().ToString("N")]) = (new(), new());
        f.Plugin.Core.Manager.SaveUserConfiguration(f.Viewer.Id.ToString("N"), "spoilerblur.json", state);
        SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        var body = await f.Untouched();
        body.Tags = ["Mine"];
        // The placeholder is kept out by refusing the save, not by putting the stored description back into it.
        await f.Save(body);
        f.AssertRefused();
        Assert.Equal(0, f.DtosBuilt);

        body.Overview = "Edited plot";
        var saved = await f.Save(body);
        Assert.Equal((1, 0), (f.ActionCalls, f.DtosBuilt));
        Assert.Equal(("Season 2, Episode 3", "Edited plot"), (saved.Name, saved.Overview));
        Assert.Equal(["Mine"], saved.Tags);
        Assert.Null(saved.CommunityRating);
    }

    // Without numbers the editor shows the placeholder as the title; it must never be saved as one, guard on or lifted meanwhile.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ThePlaceholderIsNeverSavedAsTheTitleOfAnEpisodeWithoutNumbers(bool stillGuarded)
    {
        using var f = new Fixture { Numbered = false };
        Assert.Equal("Spoiler Guard activated", (await f.Shown()).Name);
        var body = await f.Untouched();
        body.Name = "Spoiler Guard activated";
        if (!stillGuarded)
        {
            f.Plugin.Core.Manager.SaveUserConfiguration(f.Viewer.Id.ToString("N"), "spoilerblur.json", new UserSpoilerBlur());
            SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        }

        Assert.Equal("The Secret Ending", (await f.Save(body)).Name);
    }

    [Fact]
    public async Task AUserWhoGuardsNothingCanNameAnEpisodeLikeTheNumberedTitle()
    {
        using var f = new Fixture();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.Viewer.Id.ToString("N"), "spoilerblur.json", new UserSpoilerBlur());
        SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        var body = await f.Untouched();
        body.Overview = "Edited plot";
        var saved = await f.Save(body);
        Assert.Equal("Season 2, Episode 3", saved.Name);
        Assert.Equal("Edited plot", saved.Overview);
        Assert.Equal(1, f.ActionCalls);
    }

    [Fact]
    public async Task ATaglineTypedOverTheHiddenOneIsSaved()
    {
        using var f = new Fixture();
        var body = await f.Untouched();
        body.Taglines = ["New tagline"];
        var saved = await f.Save(body);
        Assert.Equal(["New tagline"], saved.Taglines);
    }

    [Fact]
    public async Task ARenamedCastMemberKeepsTheirRoleAndPlace()
    {
        using var f = new Fixture();
        var lead = Guid.Parse("11111111111111111111111111111111");
        var side = Guid.Parse("33333333333333333333333333333333");
        f.Cast =
        [
            new BaseItemPerson { Id = lead, Name = "Bryan Cranstn", Role = "Walter White", Type = PersonKind.Actor },
            new BaseItemPerson { Id = Guid.Parse("22222222222222222222222222222222"), Name = "Guest", Role = "The Villain", Type = PersonKind.GuestStar },
            new BaseItemPerson { Id = side, Name = "Aaron Paul", Role = "Jesse", Type = PersonKind.Actor },
        ];
        var shown = await f.Shown();
        Assert.All(shown.People, p => Assert.Null(p.Role));
        var body = await f.Untouched();
        body.People = [.. shown.People.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })];
        body.People[0].Name = "Bryan Cranston";
        var saved = await f.Save(body);
        Assert.Equal(["Bryan Cranston:Walter White", "Guest:The Villain", "Aaron Paul:Jesse"], saved.People.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task DeletingOneOfTwoIdenticalLookingCreditsDropsTheLaterOne()
    {
        // With roles stripped both rows read "Lead" in the editor, so which one was deleted is unknown.
        using var f = new Fixture();
        var lead = Guid.Parse("11111111111111111111111111111111");
        f.Cast =
        [
            new BaseItemPerson { Id = lead, Name = "Lead", Role = "Role A", Type = PersonKind.Actor },
            new BaseItemPerson { Id = lead, Name = "Lead", Role = "Role B", Type = PersonKind.Actor },
        ];
        var shown = await f.Shown();
        var body = await f.Untouched();
        body.People = [new BaseItemPerson { Id = lead, Name = "Lead", Type = PersonKind.Actor }];
        var saved = await f.Save(body);
        Assert.Equal(["Lead:Role A"], saved.People.Select(p => p.Name + ":" + p.Role));
        Assert.Equal(2, shown.People.Length);
    }

    [Theory]
    [InlineData("GuestStars")]
    [InlineData("All")]
    public async Task APersonCreditedTwiceKeepsEveryCreditInStoredOrder(string mode)
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerStripCastMode = mode;
        var lead = Guid.Parse("11111111111111111111111111111111");
        var guest = Guid.Parse("22222222222222222222222222222222");
        f.Cast =
        [
            new BaseItemPerson { Id = lead, Name = "Lead", Role = "The Hero", Type = PersonKind.Actor },
            new BaseItemPerson { Id = guest, Name = "Guest", Role = "The Villain", Type = PersonKind.GuestStar },
            new BaseItemPerson { Id = lead, Name = "Lead", Type = PersonKind.Director },
            new BaseItemPerson { Id = guest, Name = "Guest", Type = PersonKind.Writer },
        ];
        var shown = await f.Shown();
        // The editor posts the cast it was shown plus one new person.
        var body = await f.Untouched();
        body.People = [.. shown.People.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type }),
            new BaseItemPerson { Name = "Added", Role = "Cameo", Type = PersonKind.Actor }];
        var saved = await f.Save(body);
        Assert.Equal(["Lead/Actor/The Hero", "Guest/GuestStar/The Villain", "Lead/Director/", "Guest/Writer/", "Added/Actor/Cameo"],
            saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    [Fact]
    public async Task UntouchedSaveWithTheWholeCastHiddenKeepsTheStoredCast()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerStripCastMode = "All";
        var shown = await f.Shown();
        Assert.Empty(shown.People);
        var body = await f.Untouched();
        body.People = [];
        var saved = await f.Save(body);
        Assert.Equal(["Lead:The Hero", "Guest:The Villain"], saved.People.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task AFailedCheckForAGuardingUserRefusesTheSave()
    {
        using var f = new Fixture();
        f.DtoFails = true;
        await f.Save(await f.Untouched());
        Assert.Equal(0, f.ActionCalls);
        Assert.Equal(StatusCodes.Status409Conflict, Assert.IsType<ObjectResult>(f.Refused).StatusCode);
    }

    [Theory]
    [InlineData(-1, new[] { "A/Actor/Hero", "B/GuestStar/Walter", "B/Writer/" })]
    [InlineData(2, new[] { "A/Actor/Hero", "B/GuestStar/Walter" })]
    public async Task AWatchedTitlesCastWithAHiddenAndAVisibleCreditForOnePersonSavesAsSent(int deleted, string[] expected)
    {
        // Watched, so the editor showed the whole cast; on the unwatched strip B's guest credit is hidden.
        using var f = new Fixture();
        f.Played = true;
        var b = Guid.Parse("55555555555555555555555555555555");
        f.Cast =
        [
            new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "A", Role = "Hero", Type = PersonKind.Actor },
            new BaseItemPerson { Id = b, Name = "B", Role = "Walter", Type = PersonKind.GuestStar },
            new BaseItemPerson { Id = b, Name = "B", Type = PersonKind.Writer },
        ];
        var body = f.Stored();
        body.People = [.. body.People.Where((p, i) => i != deleted)];
        var saved = await f.Save(body);
        Assert.Equal(expected, saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    [Theory]
    [InlineData("rename")]
    [InlineData("kind")]
    [InlineData("delete")]
    [InlineData("clear")]
    public async Task AWatchedEpisodesEditorThatShowedTheRealCastSavesItsEdits(string edit)
    {
        using var f = new Fixture();
        f.Played = true;
        var body = f.Stored();
        var guest = body.People[1];
        switch (edit)
        {
            case "rename": guest.Name = "Guest Renamed"; break;
            case "kind": guest.Type = PersonKind.Actor; break;
            case "delete": body.People = [body.People[0]]; break;
            case "clear": body.CommunityRating = null; body.Tags = []; break;
        }

        var saved = await f.Save(body);
        var expected = edit switch
        {
            "rename" => new[] { "Lead/Actor/The Hero", "Guest Renamed/GuestStar/The Villain" },
            "kind" => new[] { "Lead/Actor/The Hero", "Guest/Actor/The Villain" },
            "delete" => new[] { "Lead/Actor/The Hero" },
            _ => new[] { "Lead/Actor/The Hero", "Guest/GuestStar/The Villain" },
        };
        Assert.Equal(expected, saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
        if (edit == "clear")
        {
            Assert.Null(saved.CommunityRating);
            Assert.Empty(saved.Tags);
        }
    }

    [Fact]
    public async Task AWatchedEpisodesEditorOpenedWhileProtectedStillKeepsAHiddenGuestOnRename()
    {
        // Pass 2 with an edited credit the unwatched strip hides (All mode hides everyone).
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerStripCastMode = "All";
        var body = await f.Untouched();
        f.Played = true;
        body.People = [new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead Fixed", Type = PersonKind.Actor }];
        var saved = await f.Save(body);
        Assert.Equal(["Lead Fixed/Actor/", "Guest/GuestStar/The Villain"], saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    [Fact]
    public async Task AnAdvancedModeNextEpisodeEditorSavedAfterWatchingKeepsTheHiddenFields()
    {
        // The next episode shows its real name and description but hides the rest; it is watched before Save.
        using var f = new Fixture();
        var cfg = f.Plugin.Plugin.Configuration;
        cfg.SpoilerAdvancedMode = true;
        cfg.SpoilerNextEpisodeStripOverview = false;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        var shown = await f.Shown();
        Assert.Equal("The Secret Ending", shown.Name);
        Assert.Equal("Secret plot", shown.Overview);
        Assert.Empty(shown.Tags!);
        f.Played = true;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 4);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        Assert.Equal(["Secret tag", "Another"], saved.Tags);
        Assert.Equal(9.1f, saved.CommunityRating);
        Assert.Equal(["Secret tagline"], saved.Taglines);
        Assert.NotNull(saved.PremiereDate);
        Assert.Equal(["Lead:The Hero", "Guest:The Villain"], saved.People!.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task AWatchedRealValuesEditorWithoutTitleOrDescriptionHidingSavesItsDeletes()
    {
        using var f = new Fixture();
        var cfg = f.Plugin.Plugin.Configuration;
        cfg.SpoilerReplaceTitle = false;
        cfg.SpoilerStripOverview = false;
        f.Played = true;
        var shown = await f.Shown();
        Assert.Equal(["Secret tag", "Another"], shown.Tags);
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle, ForcedSortName = shown.ForcedSortName, Overview = shown.Overview,
            Tags = ["Secret tag"], Taglines = shown.Taglines, CommunityRating = null, CriticRating = shown.CriticRating, CustomRating = shown.CustomRating, PremiereDate = shown.PremiereDate,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        Assert.Equal(["Secret tag"], saved.Tags);
        Assert.Null(saved.CommunityRating);
    }

    [Fact]
    public async Task AStaleEditorKeepsTheTitleWhenWatchingAnotherEpisodeRevealsIt()
    {
        // Loaded as a current-season episode (title hidden); S2E2 is then watched elsewhere, so this
        // episode becomes the next one, whose title advanced mode shows by default.
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerAdvancedMode = true;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 2);
        var shown = await f.Shown();
        Assert.Equal("Season 2, Episode 3", shown.Name);
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        Assert.Equal("The Secret Ending", (await f.Shown()).Name);
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        Assert.Equal(["Secret tag", "Another"], saved.Tags);
        Assert.Equal("The Secret Ending|Original secret|Secret sort|Custom|9.1", $"{saved.Name}|{saved.OriginalTitle}|{saved.ForcedSortName}|{saved.CustomRating}|{saved.CommunityRating}");
        Assert.Equal(["Lead:The Hero", "Guest:The Villain"], saved.People!.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task AWatchedRealValuesEditorThatChangesTheOnlyAlwaysHiddenFieldSavesItsClears()
    {
        // No tags, tagline or guest stars, so the air date is the only always-hidden field; it is changed.
        using var f = new Fixture();
        f.Bare = true;
        f.Cast = [new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead", Role = "The Hero", Type = PersonKind.Actor }];
        f.Played = true;
        var shown = await f.Shown();
        Assert.Equal("The Secret Ending", shown.Name);
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle, ForcedSortName = shown.ForcedSortName, Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = shown.CriticRating, CustomRating = shown.CustomRating,
            PremiereDate = new DateTime(2005, 12, 26, 0, 0, 0, DateTimeKind.Utc),
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        Assert.Equal(new DateTime(2005, 12, 26, 0, 0, 0, DateTimeKind.Utc), saved.PremiereDate);
        Assert.Null(saved.CommunityRating);
    }

    [Fact]
    public async Task WithTitleReplacementOffARoleClearedOnAProtectedEpisodeStaysCleared()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerReplaceTitle = false;
        var shown = await f.Shown();
        Assert.Equal("The Hero", shown.People![0].Role);
        var body = await f.Untouched();
        body.Name = shown.Name;
        body.People = [new BaseItemPerson { Id = shown.People[0].Id, Name = "Lead", Role = "", Type = PersonKind.Actor }];
        var saved = await f.Save(body);
        Assert.Equal(["Lead:", "Guest:The Villain"], saved.People!.Select(p => p.Name + ":" + p.Role));
        Assert.Equal(9.1f, saved.CommunityRating);
    }

    [Fact]
    public async Task AnAdvancedModeNextEpisodeWithNothingAlwaysHiddenKeepsItsRatingWhenWatchedMidEdit()
    {
        // No tags, tagline, air date or guest stars; the next episode's title is shown, the rest hidden.
        using var f = new Fixture();
        f.Bare = true;
        f.NoDate = true;
        f.Cast = [new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead", Role = "The Hero", Type = PersonKind.Actor }];
        f.Plugin.Plugin.Configuration.SpoilerAdvancedMode = true;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        var shown = await f.Shown();
        Assert.Equal("The Secret Ending", shown.Name);
        Assert.Null(shown.CommunityRating);
        f.Played = true;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 4);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        Assert.Equal(9.1f, saved.CommunityRating);
        Assert.Equal(88f, saved.CriticRating);
        Assert.Equal("Secret plot", saved.Overview);
    }

    [Theory]
    [InlineData(BaseItemKind.Movie)]
    [InlineData(BaseItemKind.Series)]
    public async Task UntouchedSaveOfAProtectedMovieOrSeriesKeepsEveryStoredValue(BaseItemKind kind)
    {
        using var f = new Fixture { Kind = kind };
        f.GuardItemItself();
        var shown = await f.Shown();
        Assert.Null(shown.CommunityRating);
        Assert.Empty(shown.Tags!);
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [.. shown.Tags!], Taglines = [.. shown.Taglines ?? []], CommunityRating = shown.CommunityRating, CriticRating = shown.CriticRating,
            CustomRating = shown.CustomRating ?? "", PremiereDate = shown.PremiereDate,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
            ProviderIds = shown.ProviderIds,
        };
        var saved = await f.Save(body);
        var stored = f.Stored();
        Assert.Equal(stored.Name, saved.Name);
        Assert.Equal(stored.OriginalTitle, saved.OriginalTitle);
        Assert.Equal(stored.ForcedSortName, saved.ForcedSortName);
        Assert.Equal(stored.CustomRating, saved.CustomRating);
        Assert.Equal(stored.Overview, saved.Overview);
        Assert.Equal(stored.CommunityRating, saved.CommunityRating);
        Assert.Equal(stored.CriticRating, saved.CriticRating);
        Assert.Equal(stored.Tags, saved.Tags);
        Assert.Equal(stored.Taglines, saved.Taglines);
        Assert.Equal(stored.PremiereDate, saved.PremiereDate);
        Assert.Equal(stored.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"), saved.People!.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    // The editor was opened on one version before another was watched: what it was shown blank is still not a change.
    [Fact]
    public async Task AFilmWatchedInAnotherVersionMeanwhileKeepsWhatTheEditorWasNotShown()
    {
        using var f = new Fixture { Kind = BaseItemKind.Movie };
        f.GuardItemItself();
        var body = await f.Shown();
        Assert.NotEqual("Secret plot", body.Overview);
        f.WatchedVersion();
        SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        var saved = await f.Save(body);
        Assert.Equal("Secret plot", saved.Overview);
        Assert.Equal(["Secret tag", "Another"], saved.Tags);
    }

    // Jellyfin can send an item without its watched state or a season without its counts, and then the library is asked. What
    // the editor was shown before the title was watched does not depend on what the library says now.
    [Theory]
    [InlineData(BaseItemKind.Season, false)]
    [InlineData(BaseItemKind.Season, true)]
    [InlineData(BaseItemKind.Episode, true)]
    [InlineData(BaseItemKind.Movie, true)]
    public async Task AnItemSentWithoutItsWatchedStateKeepsEveryStoredValueWhenWatchedMidEdit(BaseItemKind kind, bool withoutUserData)
    {
        using var f = new Fixture { Kind = kind, WithoutUserData = withoutUserData };
        if (kind == BaseItemKind.Movie) f.GuardItemItself();
        var body = await f.Shown();
        Assert.Equal("Spoiler Guard activated", body.Overview);
        if (kind == BaseItemKind.Season) f.WatchSeason(f.ItemId);
        else f.Played = true;
        Assert.Equal("Secret plot", (await f.Shown()).Overview);
        var (saved, stored) = (await f.Save(body), f.Stored());
        Assert.Equal((stored.Name, stored.Overview, stored.CommunityRating, stored.PremiereDate), (saved.Name, saved.Overview, saved.CommunityRating, saved.PremiereDate));
        Assert.Equal(stored.Tags, saved.Tags);
        Assert.Equal(stored.Chapters?.Select(c => c.Name), saved.Chapters?.Select(c => c.Name));
        Assert.Equal(stored.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"), saved.People.Select(p => $"{p.Name}/{p.Type}/{p.Role}"));
    }

    [Fact]
    public async Task TheNameOfASeasonStartedMidEditIsPutBackToo()
    {
        using var f = new Fixture { SeasonId = Guid.NewGuid() };
        var body = await f.Shown();
        Assert.Equal("Season 2", body.SeasonName);
        f.WatchSeason(f.SeasonId!.Value);
        Assert.Equal("Season 2: The Fall of X", (await f.Shown()).SeasonName);
        Assert.Equal("Season 2: The Fall of X", (await f.Save(body)).SeasonName);
    }

    // What follows goes by one key among the item's provider ids. Jellyfin's editor sends back every id it was given, also one it does not
    // know (metadataEditor.js, onSubmit), so the key says that a form was opened while something was hidden, and what.
    private const string Key = "JeSpoilerGuard";

    /// <summary>What Jellyfin's editor posts for the item it was given: every blank field as empty text, the ids as they came.</summary>
    private static BaseItemDto Form(BaseItemDto given) => new()
    {
        Id = given.Id, Name = given.Name, OriginalTitle = given.OriginalTitle ?? "", ForcedSortName = given.ForcedSortName ?? "", Overview = given.Overview ?? "",
        CommunityRating = given.CommunityRating, CriticRating = given.CriticRating, CustomRating = given.CustomRating ?? "", PremiereDate = given.PremiereDate,
        Tags = [.. given.Tags ?? []], Taglines = [.. given.Taglines ?? []], IndexNumber = given.IndexNumber, ParentIndexNumber = given.ParentIndexNumber,
        People = [.. (given.People ?? []).Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
        ProviderIds = new(given.ProviderIds),
    };

    /// <summary>One or more edits in the form. "Reset" is the editor's button: it empties the form, the cast and every id the editor has a field for.</summary>
    private static void Edit(BaseItemDto form, string edits)
    {
        foreach (var edit in edits.Split(", "))
        {
            switch (edit)
            {
                case "nothing": break;
                case "Reset":
                    (form.Name, form.OriginalTitle, form.ForcedSortName, form.Overview, form.CustomRating) = ("", "", "", "", "");
                    (form.CommunityRating, form.CriticRating, form.PremiereDate, form.IndexNumber, form.ParentIndexNumber) = (null, null, null, null, null);
                    (form.Tags, form.Taglines, form.People, form.ProviderIds["Tmdb"]) = ([], [], [], "");
                    break;
                case "title": form.Name = "New title"; break;
                case "real title": form.Name = "The Secret Ending"; break;
                case "stand-in title": form.Name = form.ParentIndexNumber == null ? "Season 3" : "Season 2, Episode 3"; break;
                case "description": form.Overview = "New plot"; break;
                case "stand-in description": form.Overview = "Spoiler Guard activated"; break;
                case "tag": form.Tags = [.. form.Tags, "Mine"]; break;
                case "person": form.People = [.. form.People, new() { Name = "Added", Role = "Cameo", Type = PersonKind.Actor }]; break;
                case "character": form.People[0].Role = "Somebody else"; break;
                case "the rest": (form.OriginalTitle, form.ForcedSortName, form.CustomRating, form.Taglines, form.CommunityRating, form.CriticRating, form.PremiereDate) = ("O", "F", "C", ["L"], 1, 2, new DateTime(1999, 1, 1, 0, 0, 0, DateTimeKind.Utc)); break;
                case "no tags": form.Tags = []; break;
                case "no ratings": form.CommunityRating = form.CriticRating = null; break;
                case "no description": form.Overview = ""; break;
                case "no names": foreach (var person in form.People) person.Role = ""; break;
                case "no guest stars": form.People = [.. form.People.Where(p => p.Type != PersonKind.GuestStar)]; break;
                case "no people": form.People = []; break;
                default: throw new ArgumentOutOfRangeException(nameof(edits), edit, "no such edit");
            }
        }
    }

    private static string Fields(BaseItemDto i) => string.Join(" | ", i.Name, i.Overview, i.OriginalTitle, i.ForcedSortName, i.CustomRating,
        string.Join(',', i.Tags ?? []), string.Join(',', i.Taglines ?? []), i.CommunityRating, i.CriticRating, $"{i.PremiereDate:yyyy-MM-dd}",
        string.Join(',', (i.People ?? []).Select(p => p.Name + ":" + p.Role)));

    private static T Sent<T>(T body) => JsonSerializer.Deserialize<T>(JsonSerializer.Serialize(body))!;

    // Whoever had the real values in the form gets exactly what is in it, whatever that looks like.
    [Theory]
    [InlineData(BaseItemKind.Episode, "guards nothing")]
    [InlineData(BaseItemKind.Episode, "guards another show")]
    [InlineData(BaseItemKind.Episode, "watched")]
    [InlineData(BaseItemKind.Episode, "switched off")]
    [InlineData(BaseItemKind.Season, "guards nothing")]
    [InlineData(BaseItemKind.Season, "switched off")]
    [InlineData(BaseItemKind.Movie, "guards nothing")]
    [InlineData(BaseItemKind.Movie, "watched")]
    [InlineData(BaseItemKind.Movie, "switched off")]
    [InlineData(BaseItemKind.Series, "guards another show")]
    [InlineData(BaseItemKind.Series, "switched off")]
    public async Task AnOrdinaryEditIsStoredByteForByteAsItWasSent(BaseItemKind kind, string who)
    {
        string[] edits =
        [
            "nothing", "Reset", "Reset, title", "Reset, real title, description", "title", "description", "no tags", "no description", "no names", "no guest stars", "no people",
            "stand-in title", "stand-in title, no tags, no ratings, no people", "no tags, no ratings", "title, description, tag, person, character, the rest",
        ];
        foreach (var edit in edits)
        {
            using var f = new Fixture { Kind = kind };
            f.Guard();
            f.Lift(who);
            var form = Form(await f.Shown());
            Assert.Equal(Fields(f.Stored()), Fields(form));
            Edit(form, edit);
            var sent = JsonSerializer.Serialize(form);
            var saved = await f.Save(form);
            Assert.Equal((edit, sent), (edit, JsonSerializer.Serialize(saved)));
            Assert.Equal((edit, 1, 0), (edit, f.ActionCalls, f.DtosBuilt));
        }
    }

    // A form that did not have them loses nothing, whatever became of the guard since it was opened, and what was typed is kept.
    [Theory]
    [InlineData(BaseItemKind.Episode, "GuestStars")]
    [InlineData(BaseItemKind.Episode, "All")]
    [InlineData(BaseItemKind.Season, "GuestStars")]
    [InlineData(BaseItemKind.Movie, "GuestStars")]
    [InlineData(BaseItemKind.Movie, "All")]
    [InlineData(BaseItemKind.Series, "GuestStars")]
    [InlineData(BaseItemKind.Video, "GuestStars")]
    public async Task AFormThatWasOpenedUnderAGuardLosesNothingAndKeepsWhatWasTyped(BaseItemKind kind, string castMode)
    {
        foreach (var since in new[] { "nothing happened", "guards nothing", "watched", "switched off", "another person saves", "another text", "restarted" })
        {
            foreach (var edit in new[] { "nothing", "title, description, tag, person", "real title, description", "the rest" })
            {
                var f = new Fixture { Kind = kind };
                try
                {
                    f.Plugin.Plugin.Configuration.SpoilerStripCastMode = castMode;
                    f.Guard();
                    var form = Form(await f.Shown());
                    Assert.NotEqual(Fields(f.Stored()), Fields(form));
                    if (since == "restarted")
                    {
                        // Another process, which never saw the form opened and guards nothing.
                        f.Dispose();
                        f = new Fixture { Kind = kind };
                        f.Lift("guards nothing");
                    }

                    f.Lift(since);
                    Edit(form, edit);
                    var expected = f.Stored();
                    Edit(expected, edit);
                    var saved = await f.Save(Sent(form));
                    Assert.Equal((since, edit, 1, Fields(expected)), (since, edit, f.ActionCalls, Fields(saved)));
                    Assert.Equal(["Tmdb"], saved.ProviderIds.Keys);
                }
                finally
                {
                    f.Dispose();
                }
            }
        }
    }

    // Reset empties what the form showed. What it did not show is not known to the person, so it stays.
    [Fact]
    public async Task ResetInAFormThatWasOpenedUnderAGuardEmptiesOnlyWhatItShowed()
    {
        using var f = new Fixture();
        var form = Form(await f.Shown());
        Edit(form, "Reset, title");
        Assert.Equal("New title |  | Original secret | Secret sort | Custom | Secret tag,Another | Secret tagline | 9.1 | 88 | 2005-12-25 | Guest:The Villain", Fields(await f.Save(Sent(form))));
    }

    // Titles that are shown stay out of it: advanced mode shows the next episode's, and then a cleared name is an edit like any other.
    [Fact]
    public async Task OnlyTheFieldsThatWereReplacedAreLookedAt()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerAdvancedMode = true;
        f.Progress.Next = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        var form = Form(await f.Shown());
        Assert.Equal("The Secret Ending", form.Name);
        Edit(form, "stand-in title, no names");
        (form.OriginalTitle, form.CustomRating) = ("", "");
        var saved = await f.Save(Sent(form));
        Assert.Equal("Season 2, Episode 3 | Secret plot |  | Secret sort |  | Secret tag,Another | Secret tagline | 9.1 | 88 | 2005-12-25 | Lead:,Guest:The Villain", Fields(saved));
    }

    [Fact]
    public async Task TheKeyIsInACopyOfTheIdsAndSaysNothingOfTheRealValues()
    {
        using var f = new Fixture();
        var shown = await f.Shown();
        Assert.Equal("42", shown.ProviderIds["Tmdb"]);
        Assert.Matches("^([A-Z]([0-9a-f]{8})?)+$", shown.ProviderIds[Key]);
        Assert.Equal(["Tmdb"], f.Ids.Keys);
        // The same letters for a title whose hidden values are others.
        var other = f.Stored();
        (other.Name, other.Overview, other.Tags, other.CommunityRating) = ("Else", "Else", ["Else"], 1);
        await f.Run("UserLibrary", "GetItem", new Dictionary<string, object?>(), other);
        Assert.Equal(shown.ProviderIds[Key], other.ProviderIds[Key]);
    }

    // Only a form can bring it back, so nothing else has it: no list, no person who may not save, no title that shows its real values.
    [Theory]
    [InlineData("a list")]
    [InlineData("not an administrator")]
    [InlineData("watched")]
    [InlineData("guards nothing")]
    [InlineData("switched off")]
    public async Task AnAnswerThatNoFormStartsFromHasNoKey(string why)
    {
        using var f = new Fixture { Admin = why != "not an administrator" };
        f.Lift(why);
        var dto = f.Stored();
        if (why == "a list") await f.Run("Items", "GetItems", new Dictionary<string, object?>(), new MediaBrowser.Model.Querying.QueryResult<BaseItemDto>([dto]));
        else await f.Run("UserLibrary", "GetItem", new Dictionary<string, object?>(), dto);
        Assert.Equal(why is "a list" or "not an administrator" ? "Season 2, Episode 3" : "The Secret Ending", dto.Name);
        Assert.Equal(["Tmdb"], dto.ProviderIds.Keys);
    }

    [Theory]
    [InlineData("on", "")]
    [InlineData("on", "made up")]
    [InlineData("on", "NTzzzzzzzzARG00")]
    [InlineData("switched off", "made up")]
    [InlineData("switched off", "")]
    public async Task TheKeyIsTakenOutOfEverySaveAndAMadeUpOneChangesNothingThatIsFilledIn(string server, string value)
    {
        using var f = new Fixture();
        f.Lift("guards nothing");
        f.Lift(server);
        var form = Form(f.Stored());
        (form.ProviderIds[Key], form.ProviderIds[Key.ToUpperInvariant()], form.ProviderIds["Other"]) = (value, value, "7");
        form.Name = "New title";
        var saved = await f.Save(form);
        Assert.Equal(["Tmdb", "Other"], saved.ProviderIds.Keys);
        Assert.Equal(("New title", "Secret plot", 1), (saved.Name, saved.Overview, f.ActionCalls));

        // "Identify" stores the ids of what was picked.
        var picked = new MediaBrowser.Model.Providers.RemoteSearchResult { ProviderIds = new() { ["Tmdb"] = "7", [Key] = value } };
        await f.Run("ItemLookup", "ApplySearchCriteria", new Dictionary<string, object?> { ["itemId"] = f.ItemId, ["searchResult"] = picked }, null);
        Assert.Equal(["Tmdb"], picked.ProviderIds.Keys);
        Assert.Equal(1, f.ActionCalls);
    }

    // A program that reads titles from a list and posts them back, or a form that was opened before the answers had the key.
    [Theory]
    [InlineData("nothing happened", "nothing")]
    [InlineData("nothing happened", "title, tag, person")]
    [InlineData("guards nothing", "title, tag, person")]
    [InlineData("guards another show", "nothing")]
    [InlineData("watched", "nothing")]
    [InlineData("another person saves", "nothing")]
    public async Task ASaveWithoutTheKeyThatHoldsThePlaceholderIsRefused(string since, string edit)
    {
        using var f = new Fixture();
        var listed = f.Stored();
        await f.Run("Items", "GetItems", new Dictionary<string, object?>(), new MediaBrowser.Model.Querying.QueryResult<BaseItemDto>([listed]));
        Assert.Equal(("Season 2, Episode 3", "Spoiler Guard activated"), (listed.Name, listed.Overview));
        f.Lift(since);
        var body = Form(listed);
        Edit(body, edit);
        await f.Save(Sent(body));
        f.AssertRefused();
        Assert.Equal(0, f.DtosBuilt);
    }

    // Only that very text, where it would replace another one, tells such a save.
    [Theory]
    [InlineData("nothing happened", "Spoiler Guard activated", "Spoiler Guard activated")]
    [InlineData("nothing happened", "", "Spoiler Guard activated")]
    [InlineData("nothing happened", "Secret plot", "Not Spoiler Guard activated")]
    [InlineData("nothing happened", "Secret plot", "")]
    [InlineData("another text", "Secret plot", "Spoiler Guard activated")]
    [InlineData("switched off", "Secret plot", "Spoiler Guard activated")]
    public async Task AnyOtherSaveWithoutTheKeyIsStoredAsSent(string since, string plot, string typed)
    {
        using var f = new Fixture { Plot = plot };
        f.Lift(since);
        var body = Form(f.Stored());
        (body.Overview, body.Tags) = (typed, []);
        var sent = JsonSerializer.Serialize(body);
        Assert.Equal(sent, JsonSerializer.Serialize(await f.Save(body)));
        Assert.Equal((1, 0), (f.ActionCalls, f.DtosBuilt));
    }

    // The form showed the description and hid the rest: then the text was typed.
    [Fact]
    public async Task ThePlaceholderTypedIntoAFormWithTheKeyIsSaved()
    {
        using var f = new Fixture();
        f.Plugin.Plugin.Configuration.SpoilerStripOverview = false;
        var body = Form(await f.Shown());
        Edit(body, "stand-in description");
        var saved = await f.Save(Sent(body));
        Assert.Equal((1, "Spoiler Guard activated", "The Secret Ending"), (f.ActionCalls, saved.Overview, saved.Name));
    }

    // Jellyfin leaves what is not sent alone, and so does the check.
    [Fact]
    public async Task AProgramThatSendsOnlyAFewFieldsIsStoredAsSent()
    {
        using var f = new Fixture();
        f.Lift("watched");
        var body = new BaseItemDto { Name = "New title", Overview = "New plot", Tags = ["Mine"] };
        var sent = JsonSerializer.Serialize(body);
        Assert.Equal(sent, JsonSerializer.Serialize(await f.Save(body)));
        Assert.Equal((1, 0), (f.ActionCalls, f.DtosBuilt));
    }
}
