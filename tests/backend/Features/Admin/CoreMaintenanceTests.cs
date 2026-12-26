using System.Security.Claims;
using Jellyfin.Data;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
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
        Assert.Equal([f.Alice.Id.ToString()], onDiskBeforeRestricted.AccountDisabledUserIds);
        Assert.Equal([f.Alice.Id.ToString()], onDiskBeforeRestricted.RemoteDisabledUserIds);
        Assert.True(f.Service.GetStatus().IsActive);
        Assert.Equal(2, f.Reopen().GetStatus().AccountDisabledUserIds.Count);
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
