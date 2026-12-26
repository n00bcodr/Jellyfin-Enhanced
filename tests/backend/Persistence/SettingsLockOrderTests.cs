using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using JE.Tests.Features.MediaTags;
using JE.Tests.Features.SpoilerGuard;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;

namespace JE.Tests.Persistence;

/// <summary>
/// A save of a user's file holds the file's lock and tells its listeners, which take locks of their own. Whoever reads a
/// file under one of those locks must not wait for the file's: the two would wait for each other for ever, and with them
/// every later save, the administrator's saves and the deletion of users.
/// </summary>
[Collection("Plugin singleton")]
public class SettingsLockOrderTests
{
    [Fact]
    public async Task ASaveAndARescanOfWhoShowsTagsDoNotWaitForEachOther()
    {
        using var server = new PerfRound2TagCacheResponseTests.Endpoint(idle: true);
        var manager = server.Fixture.Core.Manager;
        var user = server.Alice.Id.ToString("N");
        manager.SaveUserConfiguration(user, "settings.json", new JellyfinEnhancedUserSettings());
        Task<bool>? rescan = null;
        manager.UserConfigurationSaved += (_, _) =>
        {
            // Inside the save, which holds the file: the scheduled task starts now and comes as far as it can.
            rescan = Until.OnThread(() => server.Cache.RescanDemandWhileIdle() == null, out var scanning);
            Until.BlockedOrEnded(scanning, rescan);
        };
        // Once more, so that the cache hears of the save after the task has started.
        server.Cache.InitializeDemand(manager);

        var save = Until.OnThread(() =>
        {
            manager.SaveUserConfiguration(user, "settings.json", new JellyfinEnhancedUserSettings { LongPress2xEnabled = true });
            return true;
        }, out var saving);
        Until.BlockedOrEnded(saving, save);

        Assert.True(save.IsCompleted || rescan!.IsCompleted, "the save waits for the task and the task for the save");
        await save.WaitAsync(Until.Hang);
        Assert.True(await rescan!.WaitAsync(Until.Hang));
        Assert.True(manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(user, "settings.json").LongPress2xEnabled);
    }

    [Theory]
    [InlineData("settings.json")]
    [InlineData("spoilerblur.json")]
    public void WhoReadsUnderALockOfItsOwnDoesNotWaitForASave(string file)
    {
        using var server = new PerfRound2TagCacheResponseTests.Endpoint(idle: true);
        var manager = server.Fixture.Core.Manager;
        var user = server.Alice.Id;
        manager.SaveUserConfiguration(user.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings());
        manager.SaveUserConfiguration(user.ToString("N"), "spoilerblur.json", new UserSpoilerBlur());
        using var resolver = new SpoilerUserResolver(manager, Mock.Of<ILibraryManager>(), server.Fixture.Core.Logger, null!);
        lock (manager.GetUserFileLock(user.ToString("N"), file))
        {
            var read = Until.OnThread(() => file == "settings.json" ? server.Cache.RescanDemandWhileIdle() == null : resolver.LoadUserState(user) != null, out _);
            Assert.True(read.Wait(Until.Hang), "the read waits for the lock a save holds");
        }
    }

    // A sleeping drive, or a network folder that does not answer: only who asked for that file waits.
    [Fact]
    public async Task ASaveDoesNotWaitForASlowReadOfAnotherPersonsFile()
    {
        using var core = new CoreFixture();
        var (slow, other) = (Guid.NewGuid().ToString("N"), Guid.NewGuid().ToString("N"));
        using var held = new HeldRead(Path.Combine(core.ConfigRoot, slow, "settings.json"));
        string? Language(string user) => core.Manager.ReadUserConfiguration<JellyfinEnhancedUserSettings>(user, "settings.json").DisplayLanguage;
        var read = Until.OnThread(() => Language(slow), out _);
        await held.Opened();
        try
        {
            await Until.OnThread(() =>
            {
                core.Manager.SaveUserConfiguration(other, "settings.json", new JellyfinEnhancedUserSettings { DisplayLanguage = "de" });
                return Language(other);
            }, out _).WaitAsync(Until.Hang);
        }
        finally { held.Finish("{\"DisplayLanguage\":\"fr\"}"); }

        Assert.Equal("fr", await read.WaitAsync(Until.Hang));
        Assert.Equal("de", Language(other));
    }

    // The same drive when the plugin asks everybody's settings who shows tags: a start of the server, the nightly task and the
    // next look after a minute do. Until everybody has answered, the tags count as shown: taken for a "no", the logos of
    // those behind the slow file would go from every poster.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task TheStartGoesOnWithoutAFileThatDoesNotAnswer(bool bobShowsLogos)
    {
        using var server = new PerfRound2TagCacheResponseTests.Endpoint();
        server.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        server.Fixture.Core.Manager.SaveUserConfiguration(server.Bob.Id.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { LogoTagsEnabled = bobShowsLogos, StatusTagsLeaving = bobShowsLogos });
        using var held = new HeldRead(SettingsOf(server, server.Alice.Id));
        var start = Until.OnThread(() =>
        {
            server.Cache.InitializeDemand(server.Fixture.Core.Manager);
            var idle = server.Cache.TryEnterIdleAtStartup();
            server.Cache.LoadFromDisk(settingsJustRead: true);
            return idle;
        }, out _);
        await held.Opened();
        try
        {
            await server.IdleClock.Waiting();
            Assert.False(start.IsCompleted);
            server.IdleClock.Advance(server.Cache.SettingsWait);
            Assert.False(await start.WaitAsync(Until.Hang), "idle although nobody knows whether Alice shows tags");
            // Whoever asks next does not wait again, and no second read hangs on the same file.
            await Until.OnThread(() => server.Cache.RescanDemandWhileIdle() != null, out _).WaitAsync(Until.Hang);
            Assert.True(server.Cache.HasReadDemand);
            Assert.True(server.Cache.HasLogoDemand());
            // Nor does the hourly task that asks whether somebody shows what is leaving soon.
            var config = server.Fixture.Plugin.Configuration;
            (config.LeavingSoonCollections, config.LeavingSoonPageEnabled, config.LeavingSoonHomeRow) = ("Leaving Soon", false, false);
            await Until.OnThread(() => new RefreshLeavingSoonTagsTask(server.Cache, server.Fixture.Core.Logger).ExecuteAsync(new Progress<double>(), default).Wait(Until.Hang), out _).WaitAsync(Until.Hang);
            Assert.Empty(server.IdleClock.Due);
        }
        finally { held.Finish("{}"); }

        // Her answer comes after all, and it is no. Without Bob the cache has its ten minutes, as when somebody switches their tags off.
        await Until.True(() => server.Cache.HasLogoDemand() == bobShowsLogos, "the logos follow what everybody's settings say");
        Assert.Equal(bobShowsLogos, server.Cache.HasReadDemand);
        Assert.Equal(bobShowsLogos ? [] : [server.IdleClock.GetUtcNow() + server.Cache.IdleGrace], server.IdleClock.Due);
        Assert.Equal(bobShowsLogos, server.Cache.AnyUserShows(TagCacheService.ShownTags.Leaving, readAgain: true));
    }

    [Fact]
    public async Task ASaveDoesNotWaitForAnotherPersonsFileWhileTheServerLooksWhoShowsTags()
    {
        using var server = new PerfRound2TagCacheResponseTests.Endpoint(idle: true);
        var manager = server.Fixture.Core.Manager;
        server.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        using var held = new HeldRead(SettingsOf(server, server.Alice.Id));
        var look = Until.OnThread(() => server.Cache.RescanDemandWhileIdle() == null, out _);
        await held.Opened();
        try
        {
            var settings = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), server.Fixture.Core, manager);
            settings.HttpContext.User = PrivacyPolicyTests.Principal(server.Bob.Id, admin: false);
            var save = Until.OnThread(() => settings.SaveUserSettingsSettings(server.Bob.Id.ToString("N"),
                new JellyfinEnhancedUserSettings { LogoTagsEnabled = true, RatingTagsEnabled = true, RatingTagsSources = ["imdb"] }), out _);
            Assert.IsType<OkObjectResult>(await save.WaitAsync(Until.Hang));
            // The administrator's save and the deletion of a user look at the same list.
            await Until.OnThread(() => { server.Cache.OnAdminSettingsChanged(); server.Cache.OnUserDeleted(Guid.NewGuid()); return true; }, out _).WaitAsync(Until.Hang);
            Assert.True(server.Cache.HasReadDemand);
            Assert.True(server.Cache.HasLogoDemand());
            Assert.False(look.IsCompleted);
        }
        finally { held.Finish("{}"); }

        Assert.False(await look.WaitAsync(Until.Hang), "Bob shows tags");
    }

    // The answer that was asked for first comes last: it is older than what was saved, or than the account's end.
    [Theory]
    [InlineData("tags off, then on", true)]
    [InlineData("tags on, then off", false)]
    [InlineData("tags on, then deleted", false)]
    public async Task ALateAnswerDoesNotReplaceANewerOne(string what, bool shown)
    {
        using var server = new PerfRound2TagCacheResponseTests.Endpoint(idle: true);
        using var held = new HeldRead(SettingsOf(server, server.Alice.Id));
        var look = Until.OnThread(() => { server.Cache.RescanDemandWhileIdle(); return true; }, out _);
        await held.Opened();
        try
        {
            await Until.OnThread(() =>
            {
                if (what.EndsWith("deleted", StringComparison.Ordinal)) server.Cache.OnUserDeleted(server.Alice.Id);
                else server.Fixture.Core.Manager.SaveUserConfiguration(server.Alice.Id.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { QualityTagsEnabled = shown });
                return true;
            }, out _).WaitAsync(Until.Hang);
        }
        finally { held.Finish(shown ? "{}" : "{\"QualityTagsEnabled\":true}"); }

        await look.WaitAsync(Until.Hang);
        Assert.Equal(shown, server.Cache.HasReadDemand);
    }

    private static string SettingsOf(PerfRound2TagCacheResponseTests.Endpoint server, Guid user)
        => Path.Combine(server.Fixture.Core.ConfigRoot, user.ToString("N"), "settings.json");

    // Windows refuses to put a file in the place of one that is being read, and the save would fail. Linux does not mind.
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task AFileIsReplacedAfterItsReadsWhereTheSystemAsksForIt(bool likeWindows)
    {
        using var core = new CoreFixture();
        var files = new FileSwap(likeWindows, Until.Hang);
        var path = Path.Combine(core.Root, "settings.json");
        Task<bool> Save(string file, out Thread saving) => Until.OnThread(() => { files.Replace(file, () => File.WriteAllText(file, "new")); return true; }, out saving);
        using var held = new HeldRead(path);
        var read = Until.OnThread(() => files.ReadText(path), out _);
        await held.Opened();
        Task<bool> save;
        try
        {
            save = Save(path, out var saving);
            if (likeWindows)
            {
                Until.BlockedOrEnded(saving, save);
                Assert.False(save.IsCompleted, "the file was replaced while it was being read");
                // One lock for everybody would let a slow drive stop every save.
                var another = Enumerable.Range(0, 1000).Select(n => path + n).First(file => files.LockOf(file) != files.LockOf(path));
                await Save(another, out _).WaitAsync(Until.Hang);
            }
            else
            {
                await save.WaitAsync(Until.Hang);
            }
        }
        finally { held.Finish("old"); }

        Assert.Equal("old", await read.WaitAsync(Until.Hang));
        await save.WaitAsync(Until.Hang);
        Assert.Equal("new", await File.ReadAllTextAsync(path));
    }

    // A network folder that is gone while a poster asks what its viewer has set: the save must end with the system's answer, for it
    // holds the lock of the person's file, and every later save and page start of that person waits for it.
    [Fact]
    public async Task ASaveDoesNotWaitForEverForAReadThatNeverEnds()
    {
        using var core = new CoreFixture();
        var files = new FileSwap(readsHoldAFile: true, TimeSpan.Zero);
        var path = Path.Combine(core.Root, "settings.json");
        using var held = new HeldRead(path);
        var read = Until.OnThread(() => files.ReadText(path), out _);
        await held.Opened();
        try
        {
            var save = Until.OnThread(() => { files.Replace(path, () => throw new IOException("being read")); return true; }, out _);
            var error = await Assert.ThrowsAsync<IOException>(() => save.WaitAsync(Until.Hang));
            Assert.Equal("being read", error.Message);
        }
        finally { held.Finish("old"); }

        Assert.Equal("old", await read.WaitAsync(Until.Hang));
        // Nothing is left behind: the next save has the file to itself.
        files.Replace(path, () => Assert.True(files.LockOf(path)!.IsWriteLockHeld));
        Assert.False(files.LockOf(path)!.IsWriteLockHeld);
    }
}
