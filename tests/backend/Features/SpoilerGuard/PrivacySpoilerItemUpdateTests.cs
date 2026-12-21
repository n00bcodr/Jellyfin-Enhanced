using System.Security.Claims;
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
        public Guid Series { get; } = Guid.NewGuid();
        public Guid ItemId { get; } = Guid.NewGuid();
        public bool Played { get; set; }
        public bool DtoFails { get; set; }
        public bool Bare { get; set; }
        public bool NoDate { get; set; }
        public BaseItemKind Kind { get; set; } = BaseItemKind.Episode;
        public BaseItemPerson[]? Cast { get; set; }
        public int ActionCalls { get; private set; }
        public IActionResult? Refused { get; private set; }
        private readonly Mock<ILibraryManager> library = new();
        private readonly Mock<IUserManager> users = new();
        private readonly SpoilerNextUnwatchedService next;
        public SpoilerNextUnwatchedService Next => next;
        private readonly SpoilerFieldStripFilter filter;

        public Fixture()
        {
            Plugin.Plugin.Configuration.SpoilerBlurEnabled = true;
            users.Setup(u => u.GetUserById(Viewer.Id)).Returns(Viewer);
            library.Setup(l => l.GetItemById(ItemId)).Returns(() => Kind switch
            {
                BaseItemKind.Movie => new MediaBrowser.Controller.Entities.Movies.Movie { Id = ItemId },
                BaseItemKind.Series => new MediaBrowser.Controller.Entities.TV.Series { Id = ItemId },
                _ => new Episode { Id = ItemId, SeriesId = Series },
            });
            var dtos = new Mock<IDtoService>();
            dtos.Setup(d => d.GetBaseItemDto(It.IsAny<BaseItem>(), It.IsAny<DtoOptions>(), It.IsAny<User?>(), It.IsAny<BaseItem?>()))
                .Returns(() => DtoFails ? throw new InvalidOperationException("boom") : Stored());
            var data = new Mock<IUserDataManager>();
            var identities = new RequestIdentityService(Mock.Of<ISessionManager>(), users.Object,
                new SpoilerIdentityService(users.Object, Plugin.Core.Logger, Plugin.Core.Paths.Object), Plugin.Core.Logger);
            var resolver = new SpoilerUserResolver(Plugin.Core.Manager, library.Object, Plugin.Core.Logger, identities);
            next = new SpoilerNextUnwatchedService(library.Object, users.Object, data.Object, Plugin.Core.Logger);
            filter = new SpoilerFieldStripFilter(resolver, library.Object, users.Object, data.Object, next, dtos.Object);
            var state = new UserSpoilerBlur();
            state.Series[Series.ToString("N")] = new();
            Plugin.Core.Manager.SaveUserConfiguration(Viewer.Id.ToString("N"), "spoilerblur.json", state);
        }

        /// <summary>The episode as stored: every field the strip touches has a real value.</summary>
        public BaseItemDto Stored() => new()
        {
            Id = ItemId, SeriesId = Kind == BaseItemKind.Episode ? Series : null, Type = Kind,
            Name = "The Secret Ending", OriginalTitle = "Original secret", ForcedSortName = "Secret sort",
            Overview = "Secret plot", Taglines = Bare ? [] : ["Secret tagline"], Tags = Bare ? [] : ["Secret tag", "Another"],
            CommunityRating = 9.1f, CriticRating = 88, CustomRating = "Custom",
            PremiereDate = NoDate ? null : new DateTime(2005, 12, 25, 0, 0, 0, DateTimeKind.Utc),
            ParentIndexNumber = 2, IndexNumber = 3,
            UserData = new UserItemDataDto { Key = "k", Played = Played },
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

        /// <summary>What the web editor posts back after loading the stripped item and changing nothing.</summary>
        public static BaseItemDto Untouched() => new()
        {
            Name = "Season 2, Episode 3", OriginalTitle = "", ForcedSortName = "", Overview = "Spoiler Guard activated",
            Tags = [], CommunityRating = null, CriticRating = null, CustomRating = "", PremiereDate = null,
            People = [new BaseItemPerson { Id = Guid.Parse("11111111111111111111111111111111"), Name = "Lead", Role = null, Type = PersonKind.Actor }],
        };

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

        private async Task Run(string controller, string action, Dictionary<string, object?> args, object? result)
        {
            var http = new DefaultHttpContext();
            http.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim("Jellyfin-UserId", Viewer.Id.ToString())], "Test"));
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

        public void Dispose() { next.Dispose(); SpoilerUserResolver.InvalidateUser(Viewer.Id.ToString("N")); Plugin.Dispose(); }
    }

    [Fact]
    public async Task UntouchedSaveOfAGuardedEpisodeKeepsEveryStoredValue()
    {
        using var f = new Fixture();
        var saved = await f.Save(Fixture.Untouched());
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
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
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
            f.Played = true;
            var saved = await f.Save(Fixture.Untouched());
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
            var saved = await f.Save(Fixture.Untouched());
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
        var body = Fixture.Untouched();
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
        var saved = await f.Save(Fixture.Untouched());
        Assert.Equal("Season 2, Episode 3", saved.Name);
        Assert.Equal("Secret plot", saved.Overview);
        Assert.Null(saved.CommunityRating);
        Assert.Empty(saved.Tags);
    }

    [Fact]
    public async Task AUserWhoGuardsNothingCanNameAnEpisodeLikeTheNumberedTitle()
    {
        using var f = new Fixture();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.Viewer.Id.ToString("N"), "spoilerblur.json", new UserSpoilerBlur());
        SpoilerUserResolver.InvalidateUser(f.Viewer.Id.ToString("N"));
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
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
        var body = Fixture.Untouched();
        body.People = [];
        var saved = await f.Save(body);
        Assert.Equal(["Lead:The Hero", "Guest:The Villain"], saved.People.Select(p => p.Name + ":" + p.Role));
    }

    [Fact]
    public async Task AFailedCheckForAGuardingUserRefusesTheSave()
    {
        using var f = new Fixture();
        f.DtoFails = true;
        await f.Save(Fixture.Untouched());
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
        f.Played = true;
        f.Plugin.Plugin.Configuration.SpoilerStripCastMode = "All";
        var body = Fixture.Untouched();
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
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        var shown = await f.Shown();
        Assert.Equal("The Secret Ending", shown.Name);
        Assert.Equal("Secret plot", shown.Overview);
        Assert.Empty(shown.Tags!);
        f.Played = true;
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 4);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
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
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 2);
        var shown = await f.Shown();
        Assert.Equal("Season 2, Episode 3", shown.Name);
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        Assert.Equal("The Secret Ending", (await f.Shown()).Name);
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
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
        var body = Fixture.Untouched();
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
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(f.ItemId, 2, 3);
        var shown = await f.Shown();
        Assert.Equal("The Secret Ending", shown.Name);
        Assert.Null(shown.CommunityRating);
        f.Played = true;
        f.Next.BoundaryComputerForTest = (_, _) => new SpoilerNextUnwatchedService.NextUnwatchedBoundary(Guid.NewGuid(), 2, 4);
        f.Next.ClockTicksForTest = () => DateTime.UtcNow.AddDays(1).Ticks;
        var body = new BaseItemDto
        {
            Name = shown.Name, OriginalTitle = shown.OriginalTitle ?? "", ForcedSortName = shown.ForcedSortName ?? "", Overview = shown.Overview,
            Tags = [], Taglines = [], CommunityRating = null, CriticRating = null, CustomRating = shown.CustomRating ?? "", PremiereDate = null,
            People = [.. shown.People!.Select(p => new BaseItemPerson { Id = p.Id, Name = p.Name, Role = p.Role, Type = p.Type })],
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
}
