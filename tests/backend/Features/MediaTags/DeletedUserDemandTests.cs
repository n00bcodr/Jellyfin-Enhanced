using Jellyfin.Data.Events.Users;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.DetailsProviders.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Events;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.ScheduledTasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using MediaBrowser.Model.Globalization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using StjSerializer = System.Text.Json.JsonSerializer;

namespace JE.Tests.Features.MediaTags;

/// <summary>
/// A deleted Jellyfin user's folder stays (docs/getting-started/settings-overview.md), but what it asks for no longer
/// keeps background work going, and administrators' "all users" actions pass it by.
/// </summary>
[Collection("Plugin singleton")]
public class DeletedUserDemandTests
{
    private sealed class Lab : IDisposable
    {
        public ApiPluginFixture Fixture { get; } = new();
        public Guid Account { get; } = Guid.NewGuid();
        public Mock<IUserManager> Users { get; } = new();
        public int Requests;
        private readonly IntegrationTransport _transport;
        private readonly MdblistService _mdblist;
        private readonly LeavingSoonService _leaving;
        private readonly ServiceProvider _http = new ServiceCollection().AddHttpClient().BuildServiceProvider();
        public TagCacheService Cache { get; }

        public Lab(bool exists, JellyfinEnhancedUserSettings settings)
        {
            var config = Fixture.Plugin.Configuration;
            config.TagCacheServerMode = true;
            config.QualityTagsEnabled = config.GenreTagsEnabled = config.LanguageTagsEnabled = config.RatingTagsEnabled = false;
            config.AgeRatingTagsEnabled = config.StatusTagsEnabled = config.AwardsTagsEnabled = config.LogoTagsEnabled = false;
            config.CustomTagsEnabled = config.NativePosterTagsEnabled = config.AudioLanguageTagSyncEnabled = config.StatusTagsLeaving = false;
            config.MdblistApiKey = "fixture-key";
            Users.Setup(u => u.GetUsersIds()).Returns(exists ? [Guid.NewGuid(), Account] : [Guid.NewGuid()]);
            Fixture.Core.Manager.SaveUserConfiguration(Account.ToString("N"), "settings.json", settings);
            _transport = new((request, _) =>
            {
                Interlocked.Increment(ref Requests);
                return Task.FromResult(IntegrationTransport.Response(request.RequestUri!.AbsolutePath == "/user" ? "{\"rate_limit\":1000,\"rate_limit_remaining\":1000}" : "[]"));
            });
            _mdblist = new MdblistService(_transport, Fixture.Core.Paths.Object, Fixture.Core.Logger);
            _leaving = new LeavingSoonService(_http.GetRequiredService<IHttpClientFactory>(), Path.Combine(Fixture.Core.Root, "leaving-soon.json"), Mock.Of<ILibraryManager>(), Fixture.Core.Logger) { Timeout = Until.Hang };
            Cache = Create<TagCacheService>(Mock.Of<ILibraryManager>(), Fixture.Core.Paths.Object, Mock.Of<ILocalizationManager>(), Fixture.Core.Logger,
                new MatroskaLanguageCache(Fixture.Core.Paths.Object, Fixture.Core.Logger), _mdblist, _leaving);
        }

        /// <summary>Makes a service as Jellyfin's container does.</summary>
        public T Create<T>(params object[] arguments) => ActivatorUtilities.CreateInstance<T>(new ServiceCollection().AddSingleton(Users.Object).BuildServiceProvider(), arguments);

        public void Dispose() { Cache.Dispose(); _mdblist.Dispose(); _http.Dispose(); _transport.Dispose(); Fixture.Dispose(); }
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void OnlyAnExistingUserKeepsLogoLookupsOn(bool exists)
    {
        using var lab = new Lab(exists, new() { LogoTagsEnabled = true });
        lab.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        Assert.Equal(exists, lab.Cache.HasLogoDemand());
    }

    // A network folder that is gone often ends in an error: that says nothing about what is in the file, and taken for a "no" the
    // logos would go from every poster until the next night. One that is broken was read, and only keeps the cache.
    [Theory]
    [InlineData("in use")]
    [InlineData("its folder is closed")]
    [InlineData("the plugin's folder cannot be reached")]
    [InlineData("broken")]
    public void AFileThatCannotBeReadIsNoNo(string how)
    {
        var broken = how == "broken";
        using var lab = new Lab(true, new() { LogoTagsEnabled = true, StatusTagsLeaving = true, RatingTagsEnabled = true, RatingTagsSources = ["imdb"] });
        lab.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        var file = Path.Combine(lab.Fixture.Core.ConfigRoot, lab.Account.ToString("N"), "settings.json");
        if (broken) File.WriteAllText(file, "{\"logoTagsEnabled\":");
        var closed = how == "its folder is closed" ? Path.GetDirectoryName(file) : how == "the plugin's folder cannot be reached" ? Path.GetDirectoryName(lab.Fixture.Core.ConfigRoot) : null;
        using (how == "in use" ? new FileStream(file, FileMode.Open, FileAccess.ReadWrite, FileShare.None) : null)
        {
            var rights = closed == null || OperatingSystem.IsWindows() ? default : File.GetUnixFileMode(closed);
            if (closed != null && !OperatingSystem.IsWindows()) File.SetUnixFileMode(closed, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            try { lab.Cache.InitializeDemand(lab.Fixture.Core.Manager); }
            finally { if (closed != null && !OperatingSystem.IsWindows()) File.SetUnixFileMode(closed, rights); }
        }

        Assert.True(lab.Cache.HasReadDemand);
        foreach (var tags in new[] { TagCacheService.ShownTags.Logos, TagCacheService.ShownTags.NamedRatings, TagCacheService.ShownTags.Leaving })
            Assert.Equal(!broken, lab.Cache.AnyUserShows(tags, readAgain: false));
        if (!broken) Assert.True(lab.Cache.HasLogoDemand());
    }

    // The cache comes back from idle for a page: logos somebody switched on in their file by hand come with it.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void OnlyTheStartTakesWhatItHasJustRead(bool atTheStart)
    {
        using var lab = new Lab(true, new() { LogoTagsEnabled = false });
        lab.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        lab.Cache.InitializeDemand(lab.Fixture.Core.Manager);
        File.WriteAllText(Path.Combine(lab.Fixture.Core.ConfigRoot, lab.Account.ToString("N"), "settings.json"), Newtonsoft.Json.JsonConvert.SerializeObject(new JellyfinEnhancedUserSettings { LogoTagsEnabled = true }));

        lab.Cache.LoadFromDisk(settingsJustRead: atTheStart);

        Assert.Equal(!atTheStart, lab.Cache.HasLogoDemand());
    }

    // The server puts old folders of users together when it starts. One that could not be read then filled the log again
    // with every look at who shows logos or named ratings, once a minute.
    [Fact]
    public void ALookAtWhoShowsTagsLeavesOldFoldersToTheNextStart()
    {
        using var lab = new Lab(true, new() { LogoTagsEnabled = true, RatingTagsEnabled = true, RatingTagsSources = ["imdb"] });
        lab.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        lab.Cache.InitializeDemand(lab.Fixture.Core.Manager);
        var old = lab.Fixture.Core.Write(lab.Account.ToString("D"), "{}");

        Assert.True(lab.Cache.HasLogoDemand());
        lab.Cache.WarmSourceRatingsForItems([new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } }], default);

        Assert.True(lab.Requests > 0);
        Assert.True(File.Exists(old), "the old folder was put away");
    }

    // Every save of settings asks who still shows logos. Jellyfin loads a user it is asked for with 300 rows of permissions
    // and preferences: with 200 users the administrator waited three seconds and more for each save.
    [Fact]
    public void ASaveOfSettingsReadsTheIdsOfAllUsersOnceAndLoadsNone()
    {
        using var lab = new Lab(true, new() { LogoTagsEnabled = false });
        lab.Fixture.Plugin.Configuration.LogoTagsMovieMode = "provider";
        for (var i = 0; i < 20; i++) lab.Fixture.Core.Manager.SaveUserConfiguration(Guid.NewGuid().ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { LogoTagsEnabled = true });

        lab.Cache.OnLogoSettingsChanged();
        Assert.False(lab.Cache.HasLogoDemand());
        lab.Users.Verify(u => u.GetUsersIds(), Times.Once);
        lab.Users.Verify(u => u.GetUserById(It.IsAny<Guid>()), Times.Never);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void OnlyAnExistingUserKeepsMdblistRequestsGoing(bool exists)
    {
        using var lab = new Lab(exists, new() { RatingTagsEnabled = true, RatingTagsSources = ["imdb"] });
        lab.Cache.WarmSourceRatingsForItems([new Movie { Id = Guid.NewGuid(), ProviderIds = new() { ["Tmdb"] = "123" } }], default);
        Assert.Equal(exists, lab.Requests > 0);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task OnlyAnExistingUserKeepsTheLeavingSoonRefreshGoing(bool exists)
    {
        using var lab = new Lab(exists, new() { StatusTagsLeaving = true });
        var asked = 0;
        var (listener, url) = Loopback.Listen();
        using var _ = (IDisposable)listener;
        var serving = Task.Run(async () =>
        {
            try
            {
                while (true)
                {
                    var context = await listener.GetContextAsync();
                    Interlocked.Increment(ref asked);
                    context.Response.ContentType = "application/json";
                    context.Response.Close("[]"u8.ToArray(), false);
                }
            }
            catch (Exception e) when (e is System.Net.HttpListenerException or InvalidOperationException) { } // stopped, perhaps before the first wait
        });
        lab.Fixture.Plugin.Configuration.LeavingSoonMaintainerrUrl = url;
        lab.Fixture.Plugin.Configuration.LeavingSoonHomeRow = false;
        lab.Fixture.Plugin.Configuration.LeavingSoonMaintainerrActions = false;
        await new RefreshLeavingSoonTagsTask(lab.Cache, lab.Fixture.Core.Logger).ExecuteAsync(new Progress<double>(), default);
        Assert.Equal(exists, asked > 0);
        listener.Stop();
        await serving;
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void OnlyAnExistingUserKeepsTheTagCacheAwake(bool exists)
    {
        using var lab = new Lab(exists, new() { QualityTagsEnabled = true });
        lab.Cache.InitializeDemand(lab.Fixture.Core.Manager);
        Assert.Equal(exists, lab.Cache.HasReadDemand);
    }

    [Fact]
    public async Task DeletingTheLastUserWhoShowsTagsEndsTheDemandAtOnce()
    {
        using var lab = new Lab(true, new() { QualityTagsEnabled = true });
        lab.Cache.InitializeDemand(lab.Fixture.Core.Manager);
        Assert.True(lab.Cache.HasReadDemand);
        var deleted = new User("here", "default", "default") { Id = lab.Account };
        lab.Users.Setup(u => u.GetUsersIds()).Returns([Guid.NewGuid()]);
        await new TagCacheAccessInvalidator(lab.Cache).OnEvent(new UserDeletedEventArgs(deleted));
        Assert.False(lab.Cache.HasReadDemand);
    }

    // Not knowing whether the account exists is not "deleted".
    [Fact]
    public void AUserLookupThatFailsCountsAsAnExistingUser()
    {
        using var lab = new Lab(true, new() { QualityTagsEnabled = true });
        lab.Users.Setup(u => u.GetUsersIds()).Throws(new InvalidOperationException("database is locked"));
        lab.Cache.InitializeDemand(lab.Fixture.Core.Manager);
        Assert.True(lab.Cache.HasReadDemand);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ActionsForAllUsersPassDeletedOnesBy(bool exists)
    {
        using var lab = new Lab(exists, new() { ShowFileSizes = false });
        lab.Fixture.Plugin.Configuration.ShowFileSizes = true;
        var controller = (JeSettingsController)ApiAssetTests.Controller(typeof(JeSettingsController), lab.Fixture.Core, lab.Users.Object, lab.Fixture.Core.Manager);
        controller.HttpContext.User = JE.Tests.Features.SpoilerGuard.PrivacyPolicyTests.Principal(Guid.NewGuid(), admin: true);
        int Count(IActionResult result, string name) => StjSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value).GetProperty(name).GetInt32();
        bool Stored() => lab.Fixture.Core.Manager.GetUserConfiguration<JellyfinEnhancedUserSettings>(lab.Account.ToString("N"), "settings.json").ShowFileSizes;

        Assert.Equal(exists ? 1 : 0, Count(controller.ApplyUserSettings(new() { Properties = ["ShowFileSizes"] }), "userCount"));
        Assert.Equal(exists, Stored());
        lab.Fixture.Core.Manager.SaveUserConfiguration(lab.Account.ToString("N"), "settings.json", new JellyfinEnhancedUserSettings { ShowFileSizes = false });
        var reset = controller.ResetAllUsersSettings();
        Assert.Equal(exists ? 1 : 0, Count(reset, "userCount"));
        Assert.Equal(exists ? 1 : 0, Count(reset, "totalUsers"));
        Assert.Equal(exists, Stored());
    }
}
