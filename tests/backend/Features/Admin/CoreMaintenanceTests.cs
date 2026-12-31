using System.Security.Claims;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Admin.Services;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Users;
using Microsoft.AspNetCore.Mvc;
using Moq;
using Newtonsoft.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Maintenance;

namespace JE.Tests.Features.Admin;

[Collection("Plugin singleton")]
public class CoreMaintenanceTests
{
    private sealed class Fixture : IDisposable
    {
        public CoreFixture Core { get; } = new();
        public Mock<IUserManager> Users { get; } = new();
        public Mock<ISessionManager> Sessions { get; } = new();
        public User Admin { get; } = Make("admin");
        public User Alice { get; } = Make("alice");
        public User Restricted { get; } = Make("restricted");
        public Dictionary<Guid, UserPolicy> Policies { get; } = new();
        public MaintenanceModeService Service { get; }
        public Fixture()
        {
            Admin.SetPermission(PermissionKind.IsAdministrator, true);
            var all = new[] { Admin, Alice, Restricted };
            Users.Setup(x => x.GetUsers()).Returns(all);
            foreach (var user in all)
            {
                Policies[user.Id] = new UserPolicy { IsDisabled = user == Restricted, EnableRemoteAccess = user != Restricted };
                Users.Setup(x => x.GetUserById(user.Id)).Returns(user);
                Users.Setup(x => x.GetUserDto(user, It.IsAny<string>())).Returns(() => new UserDto { Id = user.Id, Policy = Clone(Policies[user.Id]) });
            }
            Users.Setup(x => x.UpdatePolicyAsync(It.IsAny<Guid>(), It.IsAny<UserPolicy>()))
                .Callback<Guid, UserPolicy>((id, policy) => Policies[id] = Clone(policy)).Returns(Task.CompletedTask);
            Sessions.SetupGet(x => x.Sessions).Returns(Array.Empty<SessionInfo>());
            Service = Reopen();
        }
        private static User Make(string name) => new(name, "default", "default") { Id = Guid.NewGuid() };
        private static UserPolicy Clone(UserPolicy policy) => JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(policy))!;
        public MaintenanceModeService Reopen() => new(Users.Object, Sessions.Object, Core.Paths.Object, Core.Logger);
        public void Dispose() => Core.Dispose();
    }

    [Fact]
    public void TheListOfUsersComesFromOneQueryWithoutReadingTheirPermissionsAndPreferences()
    {
        using var core = new CoreFixture();
        var database = new Calendar.IntegrationCalendarTests.CalendarDatabase();
        User Make(string name, bool admin = false, bool image = false)
        {
            var user = new User(name, "default", "default") { Id = Guid.NewGuid() };
            user.AddDefaultPermissions();
            user.SetPermission(PermissionKind.IsAdministrator, admin);
            if (image) user.ProfileImage = new Jellyfin.Database.Implementations.Entities.ImageInfo("/avatar.png");
            return user;
        }
        User zoe = Make("Zoe"), alice = Make("alice", image: true), admin = Make("admin", admin: true);
        using (var db = database.CreateDbContext())
        {
            db.Users.AddRange(zoe, admin, alice);
            db.SaveChanges();
        }
        var manager = new Mock<IUserManager>();
        manager.Setup(m => m.GetUserById(admin.Id)).Returns(admin);
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), core, manager.Object, database);
        static ClaimsPrincipal SignedIn(User user, string role) => new(new ClaimsIdentity([new Claim("Jellyfin-UserId", user.Id.ToString("N")), new Claim(ClaimTypes.Role, role)], "test"));
        string Json(IActionResult result) => System.Text.Json.JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(result).Value);

        controller.ControllerContext.HttpContext.User = SignedIn(zoe, "User");
        Assert.IsType<ForbidResult>(controller.GetMaintenanceModeUsers());

        controller.ControllerContext.HttpContext.User = SignedIn(admin, "Administrator");
        Assert.Equal($$"""[{"Id":"{{alice.Id}}","Username":"alice","HasImage":true},{"Id":"{{zoe.Id}}","Username":"Zoe","HasImage":false}]""", Json(controller.GetMaintenanceModeUsers()));
        // Jellyfin's own list reads every permission and preference of every user: seconds on a server with 200.
        manager.Verify(m => m.GetUsers(), Times.Never);
    }

    [Theory]
    [InlineData("none", false, true)][InlineData("disable_accounts", true, true)]
    [InlineData("disable_remote", false, false)][InlineData("both", true, false)]
    public async Task ActionsExcludeAdministratorsAndRestoreOnlyMaintenanceChanges(string action, bool disabled, bool remote)
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("maintenance", 0, action, null);
        Assert.Equal(disabled, f.Policies[f.Alice.Id].IsDisabled);
        Assert.Equal(remote, f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.False(f.Policies[f.Admin.Id].IsDisabled);
        Assert.True(f.Policies[f.Admin.Id].EnableRemoteAccess);
        await f.Reopen().DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.False(f.Policies[f.Restricted.Id].EnableRemoteAccess);
    }

    [Fact]
    public async Task SelectionReconciliationRestoresPreviousActionAndInvalidIdsDoNotTargetEveryone()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        await f.Service.EnableAsync("", 0, "disable_remote", [f.Alice.Id.ToString()]);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.False(f.Policies[f.Alice.Id].EnableRemoteAccess);
        await f.Service.EnableAsync("", 0, "both", ["invalid", f.Admin.Id.ToString()]);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Service.GetStatus().RemoteDisabledUserIds);
        // A selection with no valid id at all must not fall back to "every user".
        await f.Service.EnableAsync("", 0, "both", ["invalid"]);
        Assert.True(f.Service.GetStatus().IsActive);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.False(f.Policies[f.Restricted.Id].EnableRemoteAccess);
        Assert.False(f.Policies[f.Admin.Id].IsDisabled);
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Service.GetStatus().RemoteDisabledUserIds);
    }

    [Fact]
    public async Task RepeatManualSavePreservesClockAndManualWindowWinsOverSchedule()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("first", 60, "none", null);
        var started = f.Service.GetStatus().StartedAt;
        var end = f.Service.GetStatus().EndsAt;
        await f.Service.EnableAsync("updated", 60, "none", []);
        Assert.Equal(end, f.Service.GetStatus().EndsAt);
        Assert.Equal(started, f.Service.GetStatus().StartedAt);
        Assert.Equal("updated", f.Service.GetStatus().Message);
        Assert.False(await f.Service.EnableScheduledAsync("scheduled", "", "both", null, DateTime.UtcNow.AddHours(2)));
        await f.Service.DisableScheduledWindowAsync("schedule off");
        Assert.True(f.Service.GetStatus().IsActive);
        Assert.Equal("manual", f.Service.GetStatus().Source);
    }

    [Fact]
    public async Task ScheduledWindowEndedByAdminStaysSkippedAcrossRestartButNextOccurrenceOpens()
    {
        using var f = new Fixture();
        var end = DateTime.UtcNow.AddHours(1);
        Assert.True(await f.Service.EnableScheduledAsync("scheduled", "", "both", null, end));
        await f.Service.DisableAsync(includeScheduled: false);
        Assert.True(f.Service.GetStatus().IsActive);
        await f.Service.DisableAsync();
        var restarted = f.Reopen();
        Assert.False(await restarted.EnableScheduledAsync("scheduled", "", "both", null, end));
        Assert.True(await restarted.EnableScheduledAsync("scheduled", "", "both", null, end.AddDays(1)));
    }

    [Fact]
    public async Task ExpiredPersistedWindowRestoresPoliciesAndDisablesState()
    {
        using var f = new Fixture();
        await f.Service.EnableScheduledAsync("expired", "", "both", null, DateTime.UtcNow.AddHours(-1));
        var restarted = f.Reopen();
        var state = await restarted.ExpireIfDueAsync();
        Assert.False(state.IsActive);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.False(f.Reopen().GetStatus().IsActive);
    }

    [Fact]
    public async Task FailedPolicyUpdatesAreNotRecordedAsChangesToRestore()
    {
        using var f = new Fixture();
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Service.GetStatus().RemoteDisabledUserIds);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    // Jellyfin cannot store alice's account at the start of a window: she still gets in, and the others do not.
    [Theory]
    [InlineData("saved again", false)]
    [InlineData("the timer", false)]
    [InlineData("the timer", true)] // the daily window, which nobody saves again
    public async Task WhoCouldNotBeDisabledAtTheStartIsDisabledAsSoonAsJellyfinCan(string how, bool scheduled)
    {
        using var f = new Fixture();
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        var end = DateTime.UtcNow.AddHours(1);
        var controller = (JeAdminController)ApiAssetTests.Controller(typeof(JeAdminController), f.Core, f.Users.Object, f.Service);
        controller.ControllerContext.HttpContext.User = new(new ClaimsIdentity([new Claim("Jellyfin-UserId", f.Admin.Id.ToString("N")), new Claim(ClaimTypes.Role, "Administrator")], "test"));
        async Task<string> Start()
        {
            if (scheduled) await f.Service.EnableScheduledAsync("", "", "both", null, end);
            else return System.Text.Json.JsonSerializer.Serialize(Assert.IsType<OkObjectResult>(await controller.EnableMaintenanceMode(new() { Action = "both" })).Value);
            return string.Empty;
        }

        var answer = await Start();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        StorePoliciesNormally(f, f.Alice.Id);
        var again = how == "saved again" ? await Start() : string.Empty;
        if (how == "the timer") await f.Reopen().ExpireIfDueAsync();

        Assert.True(f.Policies[f.Alice.Id].IsDisabled, "alice still gets in");
        Assert.False(f.Policies[f.Alice.Id].EnableRemoteAccess);
        if (!scheduled) Assert.Equal("""{"success":false}""", answer);
        if (how == "saved again") Assert.Equal("""{"success":true}""", again);
        var service = f.Reopen();
        Assert.True(service.GetStatus().IsActive);
        await service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
    }

    [Fact]
    public async Task WhoCannotBeDisabledIsTriedAgainWithGrowingPauses()
    {
        using var f = new Fixture();
        var attempts = 0;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((_, _) =>
        {
            attempts++;
            throw new IOException("policy store unavailable");
        });
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        await service.EnableAsync("", 0, "disable_accounts", null);
        for (var i = 0; i < 10; i++) await service.ExpireIfDueAsync();
        Assert.Equal(2, attempts);
        clock.Now += TimeSpan.FromSeconds(30);
        for (var i = 0; i < 10; i++) await service.ExpireIfDueAsync();
        Assert.Equal(3, attempts);
        Assert.Equal(1, CountLogLines(f, "ERROR", "Failed to update user"));
        // She was never disabled, so there is nothing to give back.
        Assert.Empty(service.GetStatus().AccountDisabledUserIds);
    }

    [Fact]
    public async Task FailedRestoreRemainsPendingAcrossRestartAndRetriesWithoutTouchingAlreadyRestoredUsers()
    {
        using var f = new Fixture();
        // Make both ordinary users eligible, so one restoration can succeed while the other fails.
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        await f.Service.EnableAsync("", 0, "both", null);
        var fail = true;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>()))
            .Returns<Guid, UserPolicy>((id, policy) =>
            {
                if (fail) throw new IOException("policy store unavailable");
                f.Policies[id] = policy;
                return Task.CompletedTask;
            });
        await f.Service.DisableAsync();
        Assert.False(f.Service.GetStatus().IsActive);
        Assert.Contains(f.Alice.Id.ToString(), f.Service.GetStatus().AccountDisabledUserIds);
        Assert.DoesNotContain(f.Restricted.Id.ToString(), f.Service.GetStatus().AccountDisabledUserIds);
        // An admin now changes the successfully restored user's policy. Retry must not undo it.
        f.Policies[f.Restricted.Id].IsDisabled = true;
        f.Policies[f.Restricted.Id].EnableRemoteAccess = false;
        fail = false;
        var restarted = f.Reopen();
        await restarted.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.False(f.Policies[f.Restricted.Id].EnableRemoteAccess);
        Assert.Empty(restarted.GetStatus().AccountDisabledUserIds);
        Assert.Empty(restarted.GetStatus().RemoteDisabledUserIds);
        Assert.Empty(f.Reopen().GetStatus().AccountDisabledUserIds);
    }

    [Fact]
    public async Task FailedReconcileCarriesPreviousRestorationIntentIntoTheNewWindow()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        await f.Service.EnableAsync("new", 0, "none", null);
        var state = f.Reopen().GetStatus();
        Assert.True(state.IsActive);
        Assert.Equal("none", state.Action);
        Assert.Contains(f.Alice.Id.ToString(), state.AccountDisabledUserIds);
        Assert.Contains(f.Alice.Id.ToString(), state.RemoteDisabledUserIds);
        StorePoliciesNormally(f, f.Alice.Id);
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.Empty(f.Reopen().GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Reopen().GetStatus().RemoteDisabledUserIds);
    }

    // Giving an account back fails once, while the next window takes less than the one before, or takes it from others.
    [Theory]
    [InlineData("none", true, true)] // only a message
    [InlineData("disable_accounts", false, true)] // for somebody else
    [InlineData("disable_remote", true, false)] // her account is hers again, and her remote access stays off
    public async Task WhoTheOpenWindowDoesNotConcernGetsTheirAccessBackWhileItLasts(string action, bool forAlice, bool remote)
    {
        using var f = new Fixture();
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        await service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        var attempts = 0;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((_, _) =>
        {
            attempts++;
            throw new IOException("policy store unavailable");
        });
        await service.EnableAsync("the next window", 0, action, [(forAlice ? f.Alice : f.Restricted).Id.ToString()]);
        attempts = 0;
        // Tried on every tick only at first, like after the end of a window.
        for (var i = 0; i < 10; i++) await service.ExpireIfDueAsync();
        Assert.True(attempts == 1, $"tried {attempts} times to give alice her account back while the window was open");

        StorePoliciesNormally(f, f.Alice.Id);
        clock.Now += TimeSpan.FromHours(1);
        await service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled, "alice is still disabled in a window that does not disable her");
        Assert.Equal(remote, f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(service.GetStatus().IsActive);
        Assert.Equal("the next window", f.Reopen().GetStatus().Message);

        // Taken away by hand after that, it is not JE's to give back.
        f.Policies[f.Alice.Id].IsDisabled = true;
        await service.DisableAsync();
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    // The server is updated in the middle of a window: these are files as 12.20.0.0 writes them.
    [Theory]
    [InlineData(true, "both", true)] // the window is open, and ends after the update
    [InlineData(false, "both", false)] // stopped while it was opening or ending
    [InlineData(true, "none", false)] // she is left over from the window before
    public async Task TheListOfTheVersionBeforeIsUnderstoodAfterAnUpdate(bool active, string action, bool end)
    {
        using var f = new Fixture();
        f.Policies[f.Alice.Id] = new UserPolicy { IsDisabled = true, EnableRemoteAccess = false };
        File.WriteAllText(StatePath(f), $$"""
            {
              "IsActive": {{(active ? "true" : "false")}},
              "Message": "Back at nine",
              "NotificationMessage": "",
              "Action": "{{action}}",
              "Source": "manual",
              "StartedAt": "2026-12-28T17:00:00.1234567Z",
              "EndsAt": null,
              "RequestedDurationMinutes": 0,
              "AccountDisabledUserIds": [
                "{{f.Alice.Id}}"
              ],
              "RemoteDisabledUserIds": [
                "{{f.Alice.Id}}"
              ],
              "RequestedAffectedUserIds": [],
              "SkippedScheduledWindowEnd": null
            }
            """);
        var updated = f.Reopen();
        await updated.ExpireIfDueAsync();
        Assert.Equal((active, end), (updated.GetStatus().IsActive, f.Policies[f.Alice.Id].IsDisabled));
        if (end)
        {
            await updated.EnableAsync("Back at ten", 0, action, null); // the same window with another message
            await updated.DisableAsync();
        }

        Assert.False(f.Policies[f.Alice.Id].IsDisabled, "alice is still disabled");
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.Empty(f.Reopen().GetStatus().AccountDisabledUserIds);
    }

    [Fact]
    public async Task PersistentRestoreFailureDoesNotBlockLaterWindowsAndIsRetriedWhenTheyEnd()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        await f.Service.DisableAsync();
        Assert.False(f.Service.GetStatus().IsActive);
        Assert.Contains(f.Alice.Id.ToString(), f.Service.GetStatus().AccountDisabledUserIds);
        // Retried and still failing: the new window opens anyway and keeps the pending restore.
        await f.Service.EnableAsync("next", 0, "disable_remote", null);
        Assert.True(f.Service.GetStatus().IsActive);
        Assert.Contains(f.Alice.Id.ToString(), f.Reopen().GetStatus().AccountDisabledUserIds);
        StorePoliciesNormally(f, f.Alice.Id);
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.Empty(f.Reopen().GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Reopen().GetStatus().RemoteDisabledUserIds);
    }

    [Fact]
    public async Task DeletedUsersAndUsersWithoutPolicyAreDroppedFromTheRestoreList()
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        await f.Service.EnableAsync("", 0, "both", null);
        Assert.Equal(2, f.Service.GetStatus().AccountDisabledUserIds.Count);
        f.Users.Setup(x => x.GetUserById(f.Alice.Id)).Returns((User?)null);
        f.Users.Setup(x => x.GetUserDto(f.Restricted, It.IsAny<string>())).Returns(() => new UserDto { Id = f.Restricted.Id, Policy = null! });
        await f.Service.DisableAsync();
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Service.GetStatus().RemoteDisabledUserIds);
        Assert.Empty(f.Reopen().GetStatus().AccountDisabledUserIds);
    }

    [Fact]
    public async Task NullPersistedRestoreListsDoNotBreakStartup()
    {
        using var f = new Fixture();
        File.WriteAllText(Path.Combine(f.Core.ConfigRoot, "maintenance-state.json"), "{\"IsActive\":false,\"AccountDisabledUserIds\":null,\"RemoteDisabledUserIds\":null}");
        var reopened = f.Reopen();
        await reopened.ExpireIfDueAsync();
        await reopened.EnableAsync("", 0, "none", null);
        await reopened.DisableAsync();
        Assert.False(reopened.GetStatus().IsActive);
    }

    [Fact]
    public async Task PartialReconcileFailureThenOriginalSelectionReappliesEveryUser()
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        await f.Service.EnableAsync("", 0, "both", null);
        var fail = true;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            if (fail) throw new IOException("unavailable");
            f.Policies[id] = policy;
            return Task.CompletedTask;
        });
        await f.Service.EnableAsync("", 0, "none", null);
        Assert.False(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.Equal([f.Alice.Id.ToString()], f.Service.GetStatus().AccountDisabledUserIds);
        fail = false;
        await f.Service.EnableAsync("", 0, "both", null);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.Equal(2, f.Service.GetStatus().AccountDisabledUserIds.Count);
    }

    [Fact]
    public async Task UnwritableStateStillRestoresPoliciesOnDisableAndKeepsFailuresPendingInMemory()
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        await f.Service.EnableAsync("", 0, "both", null);
        BreakStateFile(f);
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Restricted.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        await f.Service.DisableAsync();
        Assert.False(f.Service.GetStatus().IsActive);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.Equal([f.Restricted.Id.ToString()], f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Equal([f.Restricted.Id.ToString()], f.Service.GetStatus().RemoteDisabledUserIds);
        // The expiry tick retries from memory while the file is still unwritable.
        StorePoliciesNormally(f, f.Restricted.Id);
        await f.Service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Restricted.Id].IsDisabled);
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
        Assert.Empty(f.Service.GetStatus().RemoteDisabledUserIds);
        Assert.Empty(Directory.GetFiles(f.Core.ConfigRoot, "maintenance-state.json.tmp.*"));
        // Only enable refuses an unwritable journal, before touching anyone.
        await Assert.ThrowsAnyAsync<IOException>(() => f.Service.EnableAsync("", 0, "both", null));
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.False(f.Service.GetStatus().IsActive);
    }

    [Fact]
    public async Task EnableJournalFailureKeepsDisabledUserForRestorationAndStopsDisablingOthers()
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            BreakStateFile(f);
            return Task.CompletedTask;
        });
        await Assert.ThrowsAnyAsync<IOException>(() => f.Service.EnableAsync("", 0, "both", null));
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.False(f.Policies[f.Restricted.Id].IsDisabled);
        var state = f.Service.GetStatus();
        Assert.False(state.IsActive);
        Assert.Equal([f.Alice.Id.ToString()], state.AccountDisabledUserIds);
        Assert.Equal([f.Alice.Id.ToString()], state.RemoteDisabledUserIds);
        StorePoliciesNormally(f, f.Alice.Id);
        await f.Service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.Empty(f.Service.GetStatus().AccountDisabledUserIds);
    }

    [Fact]
    public async Task EnableJournalsEachDisabledUserBeforeTouchingTheNext()
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        MaintenanceState? onDiskBeforeRestricted = null;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Restricted.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            onDiskBeforeRestricted = JsonConvert.DeserializeObject<MaintenanceState>(File.ReadAllText(StatePath(f)));
            f.Policies[id] = policy;
            return Task.CompletedTask;
        });
        await f.Service.EnableAsync("", 0, "both", null);
        Assert.NotNull(onDiskBeforeRestricted);
        Assert.False(onDiskBeforeRestricted!.IsActive);
        // The next one too: noted only after the change, a stop in between left them locked out for good.
        Assert.Equal([f.Alice.Id.ToString(), f.Restricted.Id.ToString()], onDiskBeforeRestricted.AccountDisabledUserIds);
        Assert.Equal([f.Alice.Id.ToString(), f.Restricted.Id.ToString()], onDiskBeforeRestricted.RemoteDisabledUserIds);
        Assert.True(f.Service.GetStatus().IsActive);
        Assert.Equal(2, f.Reopen().GetStatus().AccountDisabledUserIds.Count);
    }

    // Jellyfin has stored that the account is off, and the server stops before JE could write anything more.
    [Theory]
    [InlineData(false)] // an administrator turns maintenance off after the start
    [InlineData(true)] // the timer alone
    public async Task AStopRightAfterAnAccountWasSwitchedOffLeavesNobodyLockedOut(bool timerOnly)
    {
        using var f = new Fixture();
        var stored = new TaskCompletionSource();
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            stored.TrySetResult();
            return new TaskCompletionSource().Task; // The process ends here.
        });
        _ = f.Service.EnableAsync("", 0, "disable_accounts", [f.Alice.Id.ToString()]);
        await stored.Task;
        StorePoliciesNormally(f, f.Alice.Id);

        var restarted = f.Reopen();
        await restarted.ExpireIfDueAsync();
        if (!timerOnly) await restarted.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled, "alice is still disabled");
    }

    // Jellyfin tells everybody who listens after it has stored an account, and what one of them throws comes back to JE.
    [Fact]
    public async Task AnAccountThatWasSwitchedOffAlthoughJellyfinReportedAnErrorIsGivenBack()
    {
        using var f = new Fixture();
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            throw new InvalidOperationException("a listener failed");
        });
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        StorePoliciesNormally(f, f.Alice.Id);
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled, "alice is still disabled");
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    [Fact]
    public async Task SomebodyAnAdministratorDisablesJustBeforeTheirTurnStaysDisabled()
    {
        using var f = new Fixture();
        f.Users.Setup(x => x.GetUserDto(f.Alice, It.IsAny<string>())).Returns(() =>
        {
            var seen = JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(f.Policies[f.Alice.Id]))!;
            f.Policies[f.Alice.Id].IsDisabled = true; // by hand, right after JE has looked
            return new UserDto { Id = f.Alice.Id, Policy = seen };
        });
        await f.Service.EnableAsync("", 0, "disable_accounts", null);
        await f.Service.DisableAsync();
        Assert.True(f.Policies[f.Alice.Id].IsDisabled, "alice was let in again");
    }

    [Theory]
    [InlineData("{\"IsActive\":true,\"AccountDisabledUserIds\":[\"")]
    [InlineData("")]
    [InlineData("null")]
    public async Task CorruptStateIsBackedUpNeverOverwrittenAndBlocksEnableUntilRemoved(string content)
    {
        using var f = new Fixture();
        File.WriteAllText(StatePath(f), content);
        var reopened = f.Reopen();
        Assert.False(reopened.GetStatus().IsActive);
        Assert.False(reopened.GetStatus().IsActive);
        await Assert.ThrowsAsync<InvalidOperationException>(() => reopened.EnableAsync("", 0, "both", null));
        await Assert.ThrowsAsync<InvalidOperationException>(() => reopened.DisableAsync());
        await reopened.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.Equal(content, File.ReadAllText(StatePath(f)));
        var backup = Assert.Single(Directory.GetFiles(f.Core.ConfigRoot, "maintenance-state.json.corrupt-*"));
        Assert.Equal(content, File.ReadAllText(backup));
        File.Delete(StatePath(f));
        await reopened.EnableAsync("", 0, "both", null);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Reopen().GetStatus().IsActive);
    }

    [Fact]
    public async Task UnreadableStateIsNotCachedAsEmpty()
    {
        if (OperatingSystem.IsWindows()) return;
        using var f = new Fixture();
        // A self-referencing link exists but every read fails, even for root.
        File.CreateSymbolicLink(StatePath(f), StatePath(f));
        var reopened = f.Reopen();
        Assert.False(reopened.GetStatus().IsActive);
        await Assert.ThrowsAsync<InvalidOperationException>(() => reopened.EnableAsync("", 0, "both", null));
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        File.Delete(StatePath(f));
        File.WriteAllText(StatePath(f), JsonConvert.SerializeObject(new MaintenanceState { IsActive = true, Message = "readable again", Action = "none" }));
        Assert.True(reopened.GetStatus().IsActive);
        Assert.Equal("readable again", reopened.GetStatus().Message);
    }

    // The server starts with wrong rights on the folder, and they are repaired while it runs.
    [Fact]
    [System.Runtime.Versioning.UnsupportedOSPlatform("windows")]
    public async Task WhoIsLockedIsStillKnownAfterAStartWithAFolderThatDoesNotOpen()
    {
        if (ClosedFolder.OpensAnyway) return;
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", null);
        MaintenanceModeService reopened;
        using (new ClosedFolder(f.Core.ConfigRoot))
        {
            reopened = f.Reopen();
            Assert.False(reopened.GetStatus().IsActive);
            await Assert.ThrowsAsync<InvalidOperationException>(() => reopened.EnableAsync("", 0, "both", null));
            await Assert.ThrowsAsync<InvalidOperationException>(() => reopened.DisableAsync());
        }

        Assert.True(reopened.GetStatus().IsActive);
        await reopened.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
    }

    [Fact]
    public async Task CheckpointFailureAfterPolicyRestoreAbortsReconciliationButKeepsTheRestore()
    {
        using var f = new Fixture();
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        await service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        var activeJournal = File.ReadAllText(StatePath(f));
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            BreakStateFile(f);
            return Task.CompletedTask;
        });
        // Re-targeting restores Alice, then her checkpoint fails: the new selection is not applied...
        await Assert.ThrowsAnyAsync<IOException>(() => service.EnableAsync("new", 0, "none", null));
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        var status = service.GetStatus();
        Assert.Equal("both", status.Action);
        Assert.False(status.IsActive);
        // ...but her restore stands, so she is no longer listed to restore.
        Assert.Empty(status.AccountDisabledUserIds);
        Assert.Empty(status.RemoteDisabledUserIds);

        // An admin then disables Alice by hand, and the disk recovers still holding the active journal.
        StorePoliciesNormally(f, f.Alice.Id);
        f.Policies[f.Alice.Id].IsDisabled = true;
        Directory.Delete(StatePath(f));
        File.WriteAllText(StatePath(f), activeJournal);
        await service.ExpireIfDueAsync();
        // The tick saves the restored state instead of restoring Alice a second time.
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        var onDisk = JsonConvert.DeserializeObject<MaintenanceState>(File.ReadAllText(StatePath(f)))!;
        Assert.False(onDisk.IsActive);
        Assert.Empty(onDisk.AccountDisabledUserIds);
        Assert.Empty(onDisk.RemoteDisabledUserIds);
    }

    private static string StatePath(Fixture f) => Path.Combine(f.Core.ConfigRoot, "maintenance-state.json");

    // A directory in place of the state file makes every later atomic replace fail.
    private static void BreakStateFile(Fixture f)
    {
        File.Delete(StatePath(f));
        Directory.CreateDirectory(StatePath(f));
    }

    private sealed class Clock : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = DateTimeOffset.UtcNow;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private static int CountLogLines(Fixture f, string level, string text)
        => Directory.GetFiles(f.Core.Root, "JellyfinEnhanced_*.log")
            .SelectMany(File.ReadAllLines)
            .Count(line => line.Contains("[" + level + "]", StringComparison.Ordinal) && line.Contains(text, StringComparison.Ordinal));

    [Fact]
    public async Task PersistentRestoreFailureRetriesWithCappedBackoffAndLogsErrorOncePerStreak()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        var attempts = 0;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((_, _) =>
        {
            attempts++;
            throw new IOException("policy store unavailable");
        });
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        await service.DisableAsync();
        Assert.Equal(1, attempts);
        // The first retry runs on the next tick; after that the wait doubles from 30 s up to an hour.
        await service.ExpireIfDueAsync();
        Assert.Equal(2, attempts);
        var expected = 2;
        foreach (var seconds in new[] { 30, 60, 120, 240, 480, 960, 1920, 3600, 3600 })
        {
            clock.Now += TimeSpan.FromSeconds(seconds - 1);
            await service.ExpireIfDueAsync();
            Assert.Equal(expected, attempts);
            clock.Now += TimeSpan.FromSeconds(1);
            await service.ExpireIfDueAsync();
            Assert.Equal(++expected, attempts);
        }

        // An admin ending maintenance again does not wait for the backoff.
        await service.DisableAsync();
        Assert.Equal(++expected, attempts);
        Assert.Equal(1, CountLogLines(f, "ERROR", "Failed to restore user"));
        Assert.Equal(expected - 1, CountLogLines(f, "WARN", "still could not be restored"));
        Assert.Contains(f.Alice.Id.ToString(), service.GetStatus().AccountDisabledUserIds);

        // Success ends the streak: the user is restored and the next failure is an Error again.
        StorePoliciesNormally(f, f.Alice.Id);
        clock.Now += TimeSpan.FromHours(1);
        await service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.Empty(service.GetStatus().AccountDisabledUserIds);
        await service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        await service.DisableAsync();
        await service.ExpireIfDueAsync();
        Assert.Equal(2, CountLogLines(f, "ERROR", "Failed to restore user"));
    }

    // Jellyfin can never store alice's account. That is no reason to let somebody else wait at the end of the window.
    [Theory]
    [InlineData("switched off")]
    [InlineData("given back")]
    public async Task AnAccountThatCanNeverBeSavedMakesNobodyElseWait(string what)
    {
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        if (what == "given back") await service.EnableAsync("", 0, "disable_accounts", [f.Alice.Id.ToString()]);
        var attempts = 0;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Callback(() => attempts++).ThrowsAsync(new IOException("broken account"));
        await service.EnableAsync("", 0, "disable_accounts", what == "given back" ? [f.Restricted.Id.ToString()] : null);
        for (var i = 0; i < 10; i++)
        {
            clock.Now += TimeSpan.FromHours(1);
            await service.ExpireIfDueAsync();
        }

        Assert.Equal(11, attempts);
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Restricted.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("database is locked"));
        await service.DisableAsync();
        StorePoliciesNormally(f, f.Restricted.Id);
        await service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Restricted.Id].IsDisabled, "still locked out after the next tick, for one failure");
        Assert.Equal(1, CountLogLines(f, "ERROR", $"Failed to restore user {f.Restricted.Id}"));

        // Her pauses are not carried into the next window either.
        if (what == "given back") return;
        await service.EnableAsync("", 0, "disable_accounts", null);
        attempts = 0;
        await service.ExpireIfDueAsync();
        Assert.Equal(1, attempts);
    }

    // The access is being given back when JE's list can no longer be saved, or the server stops. After the next start the
    // list on the drive still names alice, whatever became of her.
    [Theory]
    [InlineData("given back, then forbidden for good by an administrator", false)]
    [InlineData("not given back", true)]
    [InlineData("not given back, and Jellyfin noted that she was there", true)]
    public async Task AnOldListAfterARestartGivesBackOnlyWhatWasNotGivenBackYet(string what, bool expected)
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 60, "disable_remote", [f.Alice.Id.ToString()]);
        string? list = null;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            list = File.ReadAllText(StatePath(f));
            BreakStateFile(f);
            if (what.StartsWith("not", StringComparison.Ordinal)) return new TaskCompletionSource().Task; // The process ends here.
            f.Policies[id] = policy;
            f.Alice.OnSavingChanges(); // Jellyfin's database counts every save of an account.
            return Task.CompletedTask;
        });
        var ending = f.Service.DisableAsync();
        await Until.True(() => list != null, "alice's turn");
        if (what.StartsWith("given", StringComparison.Ordinal)) await ending;

        Directory.Delete(StatePath(f));
        File.WriteAllText(StatePath(f), list!);
        StorePoliciesNormally(f, f.Alice.Id);
        if (what.StartsWith("given", StringComparison.Ordinal)) f.Policies[f.Alice.Id].EnableRemoteAccess = false;
        if (what != "not given back") f.Alice.OnSavingChanges();
        var restarted = f.Reopen();
        await restarted.ExpireIfDueAsync();
        Assert.Equal(expected, f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.Empty(restarted.GetStatus().RemoteDisabledUserIds);

        // The next window is a new one: nothing of this is held against her.
        f.Policies[f.Alice.Id].EnableRemoteAccess = true;
        await restarted.EnableAsync("", 0, "disable_remote", null);
        for (var i = 0; i < 3; i++) f.Alice.OnSavingChanges();
        await restarted.DisableAsync();
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    [Fact]
    public async Task RestoreThatCouldNotBeSavedIsRewrittenByTheTickOnceTheDiskRecovers()
    {
        using var f = new Fixture();
        var clock = new Clock();
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, clock);
        await service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]);
        var activeJournal = File.ReadAllText(StatePath(f));
        BreakStateFile(f);
        await service.DisableAsync();
        // Restored, but only memory knows: nothing is pending, so no restore retry would save it.
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.False(service.GetStatus().IsActive);
        Assert.Empty(service.GetStatus().AccountDisabledUserIds);

        // While the disk stays broken the tick rewrites with the restore backoff, one Warning each.
        await service.ExpireIfDueAsync();
        Assert.Equal(1, CountLogLines(f, "WARN", "still could not be saved"));
        clock.Now += TimeSpan.FromSeconds(29);
        await service.ExpireIfDueAsync();
        Assert.Equal(1, CountLogLines(f, "WARN", "still could not be saved"));
        clock.Now += TimeSpan.FromSeconds(1);
        await service.ExpireIfDueAsync();
        Assert.Equal(2, CountLogLines(f, "WARN", "still could not be saved"));

        // The disk recovers still holding the active journal, which a restart would act on again.
        Directory.Delete(StatePath(f));
        File.WriteAllText(StatePath(f), activeJournal);
        Assert.True(f.Reopen().GetStatus().IsActive);
        clock.Now += TimeSpan.FromSeconds(60);
        await service.ExpireIfDueAsync();
        var onDisk = JsonConvert.DeserializeObject<MaintenanceState>(File.ReadAllText(StatePath(f)))!;
        Assert.False(onDisk.IsActive);
        Assert.Empty(onDisk.AccountDisabledUserIds);
        Assert.Empty(onDisk.RemoteDisabledUserIds);
        Assert.False(f.Reopen().GetStatus().IsActive);
        Assert.Equal(1, CountLogLines(f, "INFO", "failed write had left only in memory"));

        // Clean again: later ticks leave the file alone.
        File.WriteAllText(StatePath(f), activeJournal);
        await service.ExpireIfDueAsync();
        Assert.Equal(activeJournal, File.ReadAllText(StatePath(f)));
    }

    [Fact]
    public async Task EnableJournalThatCouldNotBeSavedReachesTheDiskEvenWhileItsRestoreKeepsFailing()
    {
        using var f = new Fixture();
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            BreakStateFile(f);
            return Task.CompletedTask;
        });
        await Assert.ThrowsAnyAsync<IOException>(() => f.Service.EnableAsync("", 0, "both", [f.Alice.Id.ToString()]));
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        // Alice is disabled but only memory lists her; her restore now fails, so no checkpoint saves it.
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("policy store unavailable"));
        Directory.Delete(StatePath(f));
        await f.Service.ExpireIfDueAsync();
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        var onDisk = f.Reopen().GetStatus();
        Assert.False(onDisk.IsActive);
        Assert.Equal([f.Alice.Id.ToString()], onDisk.AccountDisabledUserIds);
    }

    [Fact]
    public async Task CheckpointFailureStopsTheRemainingRestores()
    {
        using var f = new Fixture();
        var bob = new User("bob", "default", "default") { Id = Guid.NewGuid() };
        f.Policies[bob.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        var all = new[] { f.Admin, f.Alice, f.Restricted, bob };
        f.Users.Setup(x => x.GetUsers()).Returns(all);
        f.Users.Setup(x => x.GetUserById(bob.Id)).Returns(bob);
        f.Users.Setup(x => x.GetUserDto(bob, It.IsAny<string>())).Returns(() => new UserDto { Id = bob.Id, Policy = JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(f.Policies[bob.Id]))! });
        var service = new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, new Clock());
        await service.EnableAsync("", 0, "both", [f.Alice.Id.ToString(), bob.Id.ToString()]);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[bob.Id].IsDisabled);
        var restored = new List<Guid>();
        f.Users.Setup(x => x.UpdatePolicyAsync(It.IsAny<Guid>(), It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            restored.Add(id);
            f.Policies[id] = policy;
            BreakStateFile(f);
            return Task.CompletedTask;
        });

        // Re-targeting restores the first user, whose checkpoint then fails.
        await Assert.ThrowsAnyAsync<IOException>(() => service.EnableAsync("new", 0, "none", null));

        // The failure aborts the pass: the second user is neither restored nor dropped from the list.
        var first = Assert.Single(restored);
        var second = first == bob.Id ? f.Alice.Id : bob.Id;
        Assert.False(f.Policies[first].IsDisabled);
        Assert.True(f.Policies[second].IsDisabled);
        Assert.Equal([second.ToString()], service.GetStatus().AccountDisabledUserIds);
    }

    // Jellyfin says so when an account is saved, on its user page or anywhere else.
    private static void SavedByHand(Fixture f, User user)
        => f.Users.Raise(x => x.OnUserUpdated += null, f.Users.Object, new Jellyfin.Data.Events.GenericEventArgs<User>(user));

    // JE has switched alice off. An administrator lets her in during the window, and throws her out for good later.
    [Theory]
    [InlineData(false)]
    [InlineData(true)] // the server is restarted in between
    public async Task SomebodyLetInByHandAndDisabledAgainDuringTheWindowStaysDisabled(bool restart)
    {
        using var f = new Fixture();
        var service = f.Service;
        await service.EnableAsync("", 0, "both", null);
        var stored = new User("alice", "default", "default") { Id = f.Alice.Id };
        stored.SetPermission(PermissionKind.IsDisabled, false);
        stored.SetPermission(PermissionKind.EnableRemoteAccess, false);
        f.Users.Setup(x => x.GetUserById(f.Alice.Id)).Returns(stored);
        f.Users.Setup(x => x.GetUserDto(stored, It.IsAny<string>())).Returns(() => new UserDto { Id = stored.Id, Policy = JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(f.Policies[stored.Id]))! });
        f.Policies[f.Alice.Id].IsDisabled = false;
        SavedByHand(f, stored);
        await Until.True(() => service.GetStatus().AccountDisabledUserIds.Count == 0, "JE knows that alice is in again");
        if (restart) service = f.Reopen();
        // Neither the timer nor another save locks her out again, and her remote access is still JE's to give back.
        await service.ExpireIfDueAsync();
        await service.EnableAsync("another message", 0, "both", null);
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.False(f.Policies[f.Alice.Id].EnableRemoteAccess);

        f.Policies[f.Alice.Id].IsDisabled = true;
        stored.SetPermission(PermissionKind.IsDisabled, true);
        SavedByHand(f, stored);
        await service.DisableAsync();
        Assert.True(f.Policies[f.Alice.Id].IsDisabled, "alice was let in again");
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    [Fact]
    public async Task SomebodyMadeAnAdministratorDuringTheWindowIsNotLockedOutAnyLonger()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", null);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        f.Alice.SetPermission(PermissionKind.IsDisabled, true);
        f.Alice.SetPermission(PermissionKind.IsAdministrator, true);
        SavedByHand(f, f.Alice);
        await Until.True(() => f.Service.GetStatus().AccountDisabledUserIds.Count == 0, "alice has her account back");
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(f.Service.GetStatus().IsActive);
    }

    // Nothing more comes from Jellyfin after that one save: the timer has to find her.
    [Theory]
    [InlineData(false)] // Jellyfin could not store it when JE gave her account back
    [InlineData(true)] // made an administrator before an update to this version, or while JE was not running
    public async Task ANewAdministratorWhoIsStillLockedOutIsFoundByTheTimer(bool restart)
    {
        using var f = new Fixture();
        var service = f.Service;
        await service.EnableAsync("", 0, "both", null);
        f.Alice.SetPermission(PermissionKind.IsDisabled, true);
        f.Alice.SetPermission(PermissionKind.IsAdministrator, true);
        if (restart)
        {
            service = f.Reopen();
        }
        else
        {
            f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).ThrowsAsync(new IOException("database is locked"));
            SavedByHand(f, f.Alice);
            await Until.True(() => CountLogLines(f, "ERROR", "Failed to restore user") > 0, "JE has tried once");
            StorePoliciesNormally(f, f.Alice.Id);
        }

        await service.ExpireIfDueAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled, "the new administrator is still locked out");
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
        Assert.True(service.GetStatus().IsActive);

        // Every look reads everybody on the lists, so there is none when nothing calls for it.
        f.Users.Invocations.Clear();
        await service.ExpireIfDueAsync();
        f.Users.Verify(x => x.GetUserById(It.IsAny<Guid>()), Times.Never);
    }

    // The drive was full when the window ended, and the server stopped: after the start it is open again, though everybody is in.
    [Fact]
    public async Task SomebodyDisabledInAWindowThatIsOpenAgainAfterARestartStaysDisabled()
    {
        using var f = new Fixture();
        await f.Service.EnableAsync("", 0, "both", null);
        var open = File.ReadAllText(StatePath(f));
        BreakStateFile(f);
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Directory.Delete(StatePath(f));
        File.WriteAllText(StatePath(f), open);

        var restarted = f.Reopen();
        await restarted.ExpireIfDueAsync();
        f.Policies[f.Alice.Id].IsDisabled = true; // by hand
        await restarted.DisableAsync();
        Assert.True(f.Policies[f.Alice.Id].IsDisabled, "alice was let in again");
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    // The cases above one by one; here in any order and on top of one another.
    [Fact]
    public async Task WhateverGoesWrongBetweenTwoWritesEverybodyEndsWithWhatAnAdministratorWants()
    {
        using var f = new Fixture();
        var wrong = new List<string>();
        for (var seed = 0; seed < 250; seed++)
        {
            if (await new RandomWindows(f, seed).Run() is { } what) wrong.Add($"seed {seed}: {what}");
        }

        Assert.True(wrong.Count == 0, $"{wrong.Count} runs ended wrong.\n{string.Join("\n", wrong.OrderBy(x => x.Length).Take(5))}");
    }

    /// <summary>
    /// Three accounts as Jellyfin stores them, what an administrator wants for each, and windows that open and end while
    /// the server stops, the drive is full or Jellyfin fails at saving an account.
    /// </summary>
    private sealed class RandomWindows(Fixture f, int seed)
    {
        private sealed class Account(string name)
        {
            public Guid Id { get; } = Guid.NewGuid();
            public string Name => name;
            public UserPolicy Policy { get; set; } = new() { EnableRemoteAccess = true };
            public uint Saves { get; set; }
            public bool MayIn { get; set; } = true;
            public bool MayRemote { get; set; } = true;

            public User Read()
            {
                var user = new User(name, "default", "default") { Id = Id };
                user.SetPermission(PermissionKind.IsAdministrator, Policy.IsAdministrator);
                user.SetPermission(PermissionKind.IsDisabled, Policy.IsDisabled);
                user.SetPermission(PermissionKind.EnableRemoteAccess, Policy.EnableRemoteAccess);
                for (var i = 0; i < Saves; i++) user.OnSavingChanges();
                return user;
            }
        }

        private readonly Random _random = new(seed);
        private readonly Clock _clock = new();
        private readonly Account[] _accounts = [new("ann"), new("ben"), new("cat")];
        private readonly List<string> _steps = [];
        private (string What, Guid Who) _fault;
        private string? _wrong, _onFullDrive;
        private bool _driveFull, _noted;
        private Mock<IUserManager> _users = null!;
        private MaintenanceModeService _service = null!;
        private TaskCompletionSource _stopped = null!;

        /// <returns>What is wrong and how it came to that; null when all is well.</returns>
        public async Task<string?> Run()
        {
            File.Delete(StatePath(f));
            var cat = _accounts[2];
            (cat.Policy.IsDisabled, cat.MayIn) = (true, false); // Off before any window.
            Start();
            for (var left = _random.Next(3, 9); left > 0; left--) await Step(_accounts[_random.Next(3)]);
            await Settle();
            await Do("end", s => s.DisableAsync());
            await Settle();
            return _wrong;
        }

        private async Task Step(Account who)
        {
            switch (_random.Next(10))
            {
                case <= 2:
                    var action = new[] { "disable_accounts", "disable_remote", "both", "none" }[_random.Next(4)];
                    var all = _random.Next(3) > 0;
                    await Do($"{action} for {(all ? "all" : who.Name)}", s => s.EnableAsync("", 0, action, all ? null : [who.Id.ToString()]));
                    break;
                case 3:
                    await Do("end", s => s.DisableAsync());
                    break;
                case 4:
                    _clock.Now += TimeSpan.FromSeconds(30);
                    await Do("tick", s => s.ExpireIfDueAsync());
                    break;
                case <= 6:
                    Fault(new[] { "fails before", "fails after", "stops before", "stops after" }[_random.Next(4)], who);
                    break;
                case 7:
                    Drive(full: !_driveFull);
                    break;
                case 8:
                    Start();
                    break;
                default:
                    await ByHand(who);
                    break;
            }
        }

        /// <summary>
        /// An administrator changes an account in Jellyfin. JE has had its next try before: a change in the seconds after a
        /// stop, or while nothing can be saved, cannot always be told from what JE left undone.
        /// </summary>
        private async Task ByHand(Account who)
        {
            await Settle();
            var policy = Copy(who.Policy);
            var what = _random.Next(3);
            if (what == 0) who.MayIn = !(policy.IsDisabled = !policy.IsDisabled);
            else if (what == 1) who.MayRemote = policy.EnableRemoteAccess = !policy.EnableRemoteAccess;
            else policy.IsAdministrator = true;
            _steps.Add($"by hand {who.Name}: {(what == 0 ? $"in {who.MayIn}" : what == 1 ? $"remote {who.MayRemote}" : "administrator")}");
            if (what == 2 && _random.Next(2) == 0) Fault("fails before", who); // when JE follows
            Store(who, policy);
            await Until.True(() => _fault.What == "used" || (_service.GetStatus() is var state && !_accounts.Any(a =>
                (state.AccountDisabledUserIds.Contains(a.Id.ToString()) && (a.Policy.IsAdministrator || !a.Policy.IsDisabled))
                || (state.RemoteDisabledUserIds.Contains(a.Id.ToString()) && (a.Policy.IsAdministrator || a.Policy.EnableRemoteAccess)))), "JE has followed: " + string.Join("; ", _steps));
            await _service.DisableScheduledWindowAsync(""); // There is none: this only waits until JE has ended what it began.
            _fault = default;
        }

        private void Fault(string what, Account who)
        {
            _fault = (what, who.Id);
            _steps.Add($"(saving {who.Name} {what} it is stored)");
        }

        private void Store(Account account, UserPolicy policy, bool told = true)
        {
            (account.Policy, account.Saves) = (Copy(policy), account.Saves + 1);
            if (told) _users.Raise(x => x.OnUserUpdated += null, _users.Object, new Jellyfin.Data.Events.GenericEventArgs<User>(account.Read()));
        }

        /// <summary>Nothing goes wrong any more and JE has had its next try: nobody lacks what the open window does not take.</summary>
        private async Task Settle()
        {
            _fault = default;
            if (_driveFull) Drive(full: false);
            for (var i = 0; i < 2; i++)
            {
                _clock.Now += TimeSpan.FromHours(2);
                await Do("tick", s => s.ExpireIfDueAsync());
            }

            var state = _service.GetStatus();
            foreach (var a in _accounts)
            {
                var concerned = state.IsActive && !a.Policy.IsAdministrator && MaintenanceModeService.IsUserAffected(state, a.Id);
                if (!Right(!a.Policy.IsDisabled, a.MayIn, concerned && state.Action is "disable_accounts" or "both")) _wrong ??= $"{a.Name} in: {!a.Policy.IsDisabled}, after {string.Join("; ", _steps)}";
                if (!Right(a.Policy.EnableRemoteAccess, a.MayRemote, concerned && state.Action is "disable_remote" or "both")) _wrong ??= $"{a.Name} remote: {a.Policy.EnableRemoteAccess}, after {string.Join("; ", _steps)}";
            }
        }

        private static bool Right(bool has, bool may, bool taken) => has ? may : taken || !may;

        private async Task Do(string what, Func<MaintenanceModeService, Task> work)
        {
            _steps.Add(what);
            var working = work(_service);
            if (await Task.WhenAny(working, _stopped.Task) != working) Start();
            else if (working.Exception?.InnerException is not (null or IOException)) await working;
        }

        /// <summary>The server starts, after a stop in the middle too: whatever ran before never goes on.</summary>
        private void Start()
        {
            if (_users != null) _steps.Add("restart");
            // Jellyfin saves an account by itself too, when it notes that somebody was there: at most once before JE's first try.
            if (_users != null && !_noted && _accounts[_random.Next(3)] is { Policy.IsDisabled: false } there)
            {
                _noted = true;
                there.Saves++;
                _steps.Add($"{there.Name} was there");
            }

            var stopped = _stopped = new TaskCompletionSource();
            var users = _users = new Mock<IUserManager>();
            users.Setup(x => x.GetUsers()).Returns(() => _accounts.Select(a => a.Read()).ToArray());
            users.Setup(x => x.GetUserById(It.IsAny<Guid>())).Returns<Guid>(id => _accounts.Single(a => a.Id == id).Read());
            users.Setup(x => x.GetUserDto(It.IsAny<User>(), It.IsAny<string>())).Returns<User, string>((user, _) => new UserDto { Id = user.Id, Policy = Copy(_accounts.Single(a => a.Id == user.Id).Policy) });
            users.Setup(x => x.UpdatePolicyAsync(It.IsAny<Guid>(), It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
            {
                var account = _accounts.Single(a => a.Id == id);
                var fault = _fault.Who == id ? _fault.What : null;
                if (fault != null) _fault = ("used", default);
                if (fault is null or "fails after" or "stops after") Store(account, policy, told: fault is null);
                if (fault is "fails before" or "fails after") throw new IOException("database is locked");
                if (fault is null) return Task.CompletedTask;
                stopped.SetResult();
                return new TaskCompletionSource().Task;
            });

            // A full drive can still be read.
            var full = _driveFull;
            if (full) Drive(full: false);
            _service = new MaintenanceModeService(users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, _clock);
            _ = _service.GetStatus();
            if (full) Drive(full: true);
        }

        private void Drive(bool full)
        {
            _steps.Add(full ? "drive full" : "drive has room");
            _driveFull = full;
            if (full)
            {
                _onFullDrive = File.Exists(StatePath(f)) ? File.ReadAllText(StatePath(f)) : null;
                BreakStateFile(f);
                return;
            }

            Directory.Delete(StatePath(f));
            if (_onFullDrive != null) File.WriteAllText(StatePath(f), _onFullDrive);
        }

        private static UserPolicy Copy(UserPolicy policy) => JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(policy))!;
    }

    // The first read of the state after a start can overlap an enable. What it read before the enable must not
    // replace what the enable saved: the next save would lose the list of users to restore.
    [Fact]
    public async Task AFirstReadThatOverlapsAnEnableDoesNotForgetWhomToRestore()
    {
        using var f = new Fixture();
        using var held = new HeldRead(StatePath(f));
        var early = Task.Run(() => f.Service.GetStatus());
        await held.Opened();
        var enable = Until.OnThread(() => f.Service.EnableAsync("maintenance", 0, "both", null).Wait(Until.Hang), out var enabling);
        Until.BlockedOrEnded(enabling);
        held.Finish(JsonConvert.SerializeObject(new MaintenanceState()));
        Assert.False((await early).IsActive);
        Assert.True(await enable);

        Assert.True(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Service.GetStatus().IsActive);
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.True(f.Policies[f.Alice.Id].EnableRemoteAccess);
    }

    // Jellyfin returns detached users, so the list read before the loop does not follow what an administrator
    // saves while earlier users are being disabled.
    [Fact]
    public async Task EnableKeepsPolicyChangesMadeWhileEarlierUsersAreDisabled()
    {
        using var f = new Fixture();
        var promoted = new User("promoted", "default", "default") { Id = Guid.NewGuid() };
        var deleted = new User("deleted", "default", "default") { Id = Guid.NewGuid() };
        var edited = new User("edited", "default", "default") { Id = Guid.NewGuid() };
        foreach (var user in new[] { promoted, deleted, edited })
        {
            f.Policies[user.Id] = new UserPolicy { EnableRemoteAccess = true, MaxParentalRating = 18 };
            f.Users.Setup(x => x.GetUserById(user.Id)).Returns(user);
            f.Users.Setup(x => x.GetUserDto(user, It.IsAny<string>())).Returns(new UserDto { Id = user.Id, Policy = f.Policies[user.Id] });
        }
        f.Users.Setup(x => x.GetUsers()).Returns(new[] { f.Alice, promoted, deleted, edited });
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>((id, policy) =>
        {
            f.Policies[id] = policy;
            var administrator = new User("promoted", "default", "default") { Id = promoted.Id };
            administrator.SetPermission(PermissionKind.IsAdministrator, true);
            f.Users.Setup(x => x.GetUserById(promoted.Id)).Returns(administrator);
            f.Users.Setup(x => x.GetUserById(deleted.Id)).Returns((User?)null);
            var saved = new User("edited", "default", "default") { Id = edited.Id };
            f.Users.Setup(x => x.GetUserById(edited.Id)).Returns(saved);
            f.Users.Setup(x => x.GetUserDto(saved, It.IsAny<string>())).Returns(new UserDto { Id = edited.Id, Policy = new UserPolicy { EnableRemoteAccess = true, MaxParentalRating = 10 } });
            return Task.CompletedTask;
        });

        await f.Service.EnableAsync("maintenance", 0, "disable_accounts", null);

        Assert.True(f.Policies[edited.Id].IsDisabled);
        Assert.Equal(10, f.Policies[edited.Id].MaxParentalRating);
        f.Users.Verify(x => x.UpdatePolicyAsync(promoted.Id, It.IsAny<UserPolicy>()), Times.Never);
        f.Users.Verify(x => x.UpdatePolicyAsync(deleted.Id, It.IsAny<UserPolicy>()), Times.Never);
        Assert.Equal(new[] { f.Alice.Id.ToString(), edited.Id.ToString() }.Order(), f.Service.GetStatus().AccountDisabledUserIds.Order());
    }

    /// <summary>A window that has run out, whose restore of Alice waits and then fails; counts the restore attempts.</summary>
    private static (MaintenanceModeService Service, TaskCompletionSource Fail, Func<int> Attempts) ExpiredWindowWithFailingRestore(Fixture f)
    {
        f.Service.EnableScheduledAsync("expired", "", "disable_accounts", [f.Alice.Id.ToString()], DateTime.UtcNow.AddHours(-1)).Wait(Until.Hang);
        var fail = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var attempts = 0;
        f.Users.Setup(x => x.UpdatePolicyAsync(f.Alice.Id, It.IsAny<UserPolicy>())).Returns<Guid, UserPolicy>(async (_, _) =>
        {
            Interlocked.Increment(ref attempts);
            await fail.Task;
            throw new IOException("policy store unavailable");
        });
        return (new MaintenanceModeService(f.Users.Object, f.Sessions.Object, f.Core.Paths.Object, f.Core.Logger, new Clock()), fail, () => Volatile.Read(ref attempts));
    }

    // Callers that all saw the window expire queue behind the first. One immediate retry is intended after a first
    // failure; the others must wait like the schedule tick, or a burst pushes the next retry out to an hour.
    [Fact]
    public async Task OverlappingExpiryChecksKeepTheRestoreBackoff()
    {
        using var f = new Fixture();
        var (service, fail, attempts) = ExpiredWindowWithFailingRestore(f);
        var checks = Enumerable.Range(0, 6).Select(_ => service.ExpireIfDueAsync()).ToArray();
        fail.SetResult();
        await Task.WhenAll(checks);
        Assert.Equal(2, attempts());
        // An administrator who ends maintenance does not wait.
        await service.DisableAsync();
        Assert.Equal(3, attempts());
    }

    [Fact]
    public async Task ABurstOfStatusReadsStartsOneExpiry()
    {
        using var f = new Fixture();
        var (service, fail, attempts) = ExpiredWindowWithFailingRestore(f);
        for (var i = 0; i < 6; i++) Assert.False(service.GetStatus().IsActive);
        await Until.True(() => attempts() == 1, "the restore the expiry starts");
        fail.SetResult();
        await service.DisableAsync();
        Assert.Equal(2, attempts());
    }

    // As the daily schedule does it. What is stored for the affected users is text, which a damaged or edited settings file can break.
    [Theory]
    [InlineData("[\"{0}\"", false, false)] // cut short
    [InlineData("alice", false, false)] // a name typed into the file
    [InlineData("nobody-ticked", false, false)]
    [InlineData("null", false, false)]
    [InlineData("[\"{0}\"]", true, false)]
    [InlineData(" All ", true, true)] // typed into the file, and what it means is plain
    [InlineData("[]", true, true)]
    public async Task AChoiceOfUsersThatCannotBeReadLocksOutNobody(string stored, bool alice, bool everybody)
    {
        using var plugin = new ApiPluginFixture();
        using var f = new Fixture();
        f.Policies[f.Restricted.Id] = new UserPolicy { IsDisabled = false, EnableRemoteAccess = true };
        var config = plugin.Plugin.Configuration;
        var now = DateTime.Now;
        (config.MaintenanceScheduleEnabled, config.MaintenanceScheduleAction) = (true, "disable_accounts");
        config.MaintenanceScheduleStart = now.AddHours(-1).ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        config.MaintenanceScheduleEnd = now.AddHours(1).ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        config.MaintenanceModeAffectedUsers = stored.Replace("{0}", f.Alice.Id.ToString("N"), StringComparison.Ordinal);
        using var schedule = new MaintenanceScheduleService(f.Service, f.Core.Logger);
        var tick = typeof(MaintenanceScheduleService).GetMethod("TickAsync", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!;
        for (var i = 0; i < 2; i++) await (Task)tick.Invoke(schedule, null)!;
        Assert.Equal((alice, everybody), (f.Policies[f.Alice.Id].IsDisabled, f.Policies[f.Restricted.Id].IsDisabled));
        Assert.Equal(alice, f.Service.GetStatus().IsActive);
        Assert.Equal(alice ? 0 : 1, CountLogLines(f, "ERROR", "affected users"));
    }

    // Nobody knows then whether there is a daily window, when it ends and whom it is for. Nor is one that an administrator
    // opened ended: its switch is in the same file.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AWindowStaysAsItIsWhileTheSettingsCannotBeRead(bool scheduled)
    {
        using var plugin = new ApiPluginFixture();
        using var f = new Fixture();
        var config = plugin.Plugin.Configuration;
        var now = DateTime.Now;
        (config.MaintenanceScheduleEnabled, config.MaintenanceScheduleAction) = (scheduled, "disable_accounts");
        config.MaintenanceScheduleStart = now.AddHours(-1).ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        config.MaintenanceScheduleEnd = now.AddHours(1).ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture);
        var service = f.Service;
        async Task Tick()
        {
            using var schedule = new MaintenanceScheduleService(service, f.Core.Logger);
            await (Task)typeof(MaintenanceScheduleService).GetMethod("TickAsync", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!.Invoke(schedule, null)!;
        }

        if (scheduled) await Tick();
        else await service.EnableAsync("Back soon", 60, "disable_accounts", null);
        Assert.True(f.Policies[f.Alice.Id].IsDisabled);

        // Jellyfin is started again, and in the second case the hour is over.
        var file = Path.Combine(f.Core.ConfigRoot, "maintenance-state.json");
        if (!scheduled)
        {
            var state = Newtonsoft.Json.Linq.JObject.Parse(File.ReadAllText(file));
            state["EndsAt"] = DateTime.UtcNow.AddMinutes(-1);
            File.WriteAllText(file, state.ToString());
        }

        service = f.Reopen();
        plugin.SettingsCannotBeRead();
        for (var i = 0; i < 2; i++) await Tick();
        Assert.Equal((true, true), (f.Policies[f.Alice.Id].IsDisabled, service.GetStatus().IsActive));

        plugin.InForce(new PluginConfiguration());
        await Tick();
        Assert.Equal((false, false), (f.Policies[f.Alice.Id].IsDisabled, service.GetStatus().IsActive));
    }

    // Its switch is in the settings file and stays on. Nobody would know why the banner is back later.
    [Fact]
    public async Task AWindowEndedByHandWhileTheSettingsCannotBeReadSaysThatItsSwitchIsStillOn()
    {
        using var plugin = new ApiPluginFixture();
        using var f = new Fixture();
        await f.Service.EnableAsync("Back soon", 60, "disable_accounts", null);
        plugin.SettingsCannotBeRead();
        await f.Service.DisableAsync();
        Assert.False(f.Policies[f.Alice.Id].IsDisabled);
        Assert.Contains(Directory.GetFiles(f.Core.Root, "*.log"), log => File.ReadAllText(log).Contains("is still on in the settings file", StringComparison.Ordinal));
    }

    private static void StorePoliciesNormally(Fixture f, Guid id)
        => f.Users.Setup(x => x.UpdatePolicyAsync(id, It.IsAny<UserPolicy>()))
            .Callback<Guid, UserPolicy>((user, policy) => f.Policies[user] = JsonConvert.DeserializeObject<UserPolicy>(JsonConvert.SerializeObject(policy))!)
            .Returns(Task.CompletedTask);

    [Theory]
    [InlineData("00:00", "08:00", true)][InlineData("22:00", "06:00", true)]
    [InlineData(" 9:00 ", "10:00", true)][InlineData("24:00", "06:00", false)]
    [InlineData("12:60", "06:00", false)][InlineData("06:00", "06:00", false)]
    [InlineData(null, "06:00", false)][InlineData("bogus", "06:00", false)]
    public void ScheduleParsingRejectsInvalidOrZeroLengthWindows(string? start, string? end, bool expected)
        => Assert.Equal(expected, MaintenanceScheduleService.TryParseWindow(start, end, out _, out _));

    [Theory]
    [InlineData(21, 59, false, 0)][InlineData(22, 0, true, 0)][InlineData(23, 59, true, 0)]
    [InlineData(0, 0, true, -1)][InlineData(5, 59, true, -1)][InlineData(6, 0, false, 0)]
    public void OvernightWindowIncludesStartAndExcludesEnd(int hour, int minute, bool active, int startDay)
    {
        var now = new DateTime(2026, 10, 5, hour, minute, 0);
        var result = MaintenanceScheduleService.CurrentWindow(TimeSpan.FromHours(22), TimeSpan.FromHours(6), now, TimeZoneInfo.Utc);
        Assert.Equal(active, result.HasValue);
        if (active)
        {
            Assert.Equal(now.Date.AddDays(startDay).AddHours(22), result!.Value.Start);
            Assert.Equal(TimeSpan.FromHours(8), result.Value.End - result.Value.Start);
        }
    }

    [Theory]
    [InlineData(7, 0, false)][InlineData(7, 59, false)][InlineData(8, 0, true)]
    [InlineData(9, 59, true)][InlineData(10, 0, false)][InlineData(23, 0, false)]
    public void SameDayWindowCoversOnlyItsOwnHours(int hour, int minute, bool active)
    {
        // 08:00-10:00 lasts two hours; it must not run on into the next morning.
        var now = new DateTime(2026, 10, 5, hour, minute, 0);
        var result = MaintenanceScheduleService.CurrentWindow(TimeSpan.FromHours(8), TimeSpan.FromHours(10), now, TimeZoneInfo.Utc);
        Assert.Equal(active, result.HasValue);
        if (active)
        {
            Assert.Equal(now.Date.AddHours(8), result!.Value.Start);
            Assert.Equal(now.Date.AddHours(10), result.Value.End);
        }
    }

    // The scheduled window of each minute of a night, as the server's clock shows it.
    private static List<(DateTime Now, DateTime Start, DateTime End)> Night(string start, string end, DateTime firstUtc, string city = "Europe/Berlin")
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(city);
        Assert.True(MaintenanceScheduleService.TryParseWindow(start, end, out var from, out var to));
        return Enumerable.Range(0, 12 * 60).Select(minute => firstUtc.AddMinutes(minute))
            .Select(now => (Now: now, Window: MaintenanceScheduleService.CurrentWindow(from, to, now, zone))).Where(minute => minute.Window != null)
            .Select(minute => (minute.Now, minute.Window!.Value.Start, minute.Window.Value.End)).ToList();
    }

    // On 25 October 2026 Berlin's clocks go from 03:00 back to 02:00 (01:00 UTC): the hour before comes twice.
    [Theory]
    [InlineData("02:15", "02:45", 0, 15, 30)]
    [InlineData("01:00", "02:30", 23, 0, 90)]
    [InlineData("02:30", "03:30", 0, 30, 120)]
    [InlineData("23:00", "06:00", 21, 0, 480)]
    public void AWindowOpensOnceInTheNightTheClockGoesBack(string start, string end, int hourUtc, int minuteUtc, int minutes)
    {
        var night = Night(start, end, new DateTime(2026, 10, 24, 20, 0, 0, DateTimeKind.Utc));
        Assert.Equal((hourUtc, minuteUtc), (night[0].Now.Hour, night[0].Now.Minute));
        // One stretch without a gap: nobody is let in and thrown out again.
        Assert.Equal(minutes, night.Count);
        Assert.Equal(TimeSpan.FromMinutes(minutes - 1), night[^1].Now - night[0].Now);
        Assert.Single(night.Select(minute => minute.Start).Distinct());
        Assert.All(night, minute => Assert.Equal(night[^1].Now.AddMinutes(1), minute.End));
    }

    // On 29 March 2026 they go from 02:00 on to 03:00 (01:00 UTC): the time people are told must be the time it ends.
    [Theory]
    [InlineData("01:00", "02:30", 60)]
    [InlineData("02:30", "04:00", 60)]
    [InlineData("23:00", "06:00", 360)]
    public void TheEndOfAWindowIsToldRightInTheNightTheClockGoesForward(string start, string end, int minutes)
    {
        var night = Night(start, end, new DateTime(2026, 3, 28, 20, 0, 0, DateTimeKind.Utc));
        Assert.Equal(minutes, night.Count);
        Assert.All(night, minute => Assert.Equal(night[^1].Now.AddMinutes(1), minute.End));
    }

    // Their time zones call the winter, or the month of fasting, the exception, and not the summer.
    [Theory]
    [InlineData("Europe/Dublin", 90)] // 01:00 jumps to 02:00
    [InlineData("Africa/Casablanca", 60)] // 02:00 jumps to 03:00
    public void AWindowOpensOnceWhereWinterTimeIsTheException(string city, int minutesWhereItJumps)
    {
        var zone = TimeZoneInfo.FindSystemTimeZoneById(city);
        var changes = Enumerable.Range(1, 365 * 24 - 1).Select(hour => new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddHours(hour))
            .Where(hour => zone.GetUtcOffset(hour) != zone.GetUtcOffset(hour.AddHours(-1))).ToList();
        Assert.True(changes.Count > 1); // Two, or three where the zone data knows that Morocco ends its summer time in 2026.
        foreach (var change in changes)
        {
            var night = Night("01:30", "03:30", change.AddHours(-6), city);
            Assert.Equal(zone.GetUtcOffset(change) > zone.GetUtcOffset(change.AddHours(-1)) ? minutesWhereItJumps : 180, night.Count);
            Assert.Equal(TimeSpan.FromMinutes(night.Count - 1), night[^1].Now - night[0].Now);
            Assert.All(night, minute => Assert.Equal((night[0].Now, night[^1].Now.AddMinutes(1)), (minute.Start, minute.End)));
        }
    }

    [Theory]
    [InlineData(-1, "0m")][InlineData(0, "0m")][InlineData(1, "1m")][InlineData(60, "1m")]
    [InlineData(61, "2m")][InlineData(3900, "1h 05m")]
    public void CountdownRoundsUpAndClampsExpiredWindows(int seconds, string expected)
        => Assert.Equal(expected, MaintenanceModeService.FormatCountdown(TimeSpan.FromSeconds(seconds)));
}
