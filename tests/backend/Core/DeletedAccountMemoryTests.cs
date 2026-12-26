using System.Collections;
using System.Reflection;
using Jellyfin.Data.Events.Users;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Moq;

namespace JE.Tests;

/// <summary>What the server keeps in memory for an account goes when the account is deleted.</summary>
[Collection("Plugin singleton")]
public class DeletedAccountMemoryTests
{
    private static readonly (Type Type, object? Of, string Field)[] PerAccount =
    [
        (typeof(HiddenContentResponseFilter), null, "_hcGenerations"),
        (typeof(SpoilerUserResolver), null, "_userStateGeneration"),
        (typeof(SpoilerUserResolver), null, "_userStateCache"),
        (typeof(SpoilerUserResolver), null, "_lastReadState"),
        (typeof(SpoilerUserResolver), null, "_corruptionLog"),
        (typeof(LiveState), LiveState.Current, "_users"),
        (typeof(LiveState), LiveState.Current, "_userAnswers"),
        (typeof(LiveState), LiveState.Current, "_rights"),
        (typeof(SeerrCaches), null, "_userCache"),
        (typeof(SeerrCaches), null, "_userIdCache"),
    ];

    private static List<string> Keeping(Guid user) => PerAccount
        .Where(map => ((IDictionary)map.Type.GetField(map.Field, BindingFlags.Static | BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public)!.GetValue(map.Of)!)
            .Keys.Cast<string>().Any(key => key.Replace("-", string.Empty, StringComparison.Ordinal).StartsWith(user.ToString("N"), StringComparison.OrdinalIgnoreCase)))
        .Select(map => map.Field).ToList();

    private static void Use(CoreFixture core, Guid user)
    {
        var id = user.ToString("N");
        HiddenContentResponseFilter.InvalidateUser(id);
        core.Manager.SaveUserConfiguration(id, "spoilerblur.json", new UserSpoilerBlur());
        SpoilerUserResolver.SeedUserStateCacheForTest(id);
        SpoilerUserResolver.RecordCorruption(id, "Somebody", "unreadable");
        LiveState.Current.UserChanged(id);
        LiveState.Current.Answers(id, () => "rights");
        var seerr = new PluginConfiguration { JellyseerrUrls = "http://seerr.invalid", JellyseerrApiKey = "key" };
        SeerrCaches.CacheJellyseerrUser(SeerrCaches.UserCacheKey(user.ToString(), seerr), null, SeerrCaches.UserCacheGeneration);
        lock (SeerrCaches._userIdCacheLock) SeerrCaches._userIdCache[SeerrCaches.UserCacheKey(id, seerr)] = ("7", DateTime.UtcNow);
    }

    [Fact]
    public async Task NothingIsKeptOfADeletedAccountAndAllOfTheOthers()
    {
        using var f = new ApiPluginFixture();
        var (deleted, stays) = (new User("deleted", "default", "default") { Id = Guid.NewGuid() }, Guid.NewGuid());
        Use(f.Core, deleted.Id);
        Use(f.Core, stays);
        Assert.Equal(PerAccount.Length, Keeping(deleted.Id).Count);

        var markers = new SpoilerIdentityService(Mock.Of<IUserManager>(), f.Core.Logger, f.Core.Paths.Object);
        var identity = new RequestIdentityService(Mock.Of<ISessionManager>(), Mock.Of<IUserManager>(), markers, f.Core.Logger);
        await new UserDeletedIdentityInvalidator(identity, markers).OnEvent(new UserDeletedEventArgs(deleted));

        Assert.Empty(Keeping(deleted.Id));
        Assert.Equal(PerAccount.Length, Keeping(stays).Count);
        await new UserDeletedIdentityInvalidator(identity, markers).OnEvent(new UserDeletedEventArgs(new User("other", "default", "default") { Id = stays }));
    }
}
