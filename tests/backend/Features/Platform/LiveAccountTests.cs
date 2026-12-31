using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Database.Implementations.Enums;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.PublicApi;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;

namespace JE.Tests.Features.Platform;

// The last part of Live.Answers: what a browser that was closed compares to learn that the account may see something else now.
public class LiveAccountTests
{
    private static User Account(Action<User>? change = null)
    {
        var user = new User("alice", "default", "default") { Id = new Guid("11111111-1111-1111-1111-111111111111"), MaxParentalRatingScore = 13 };
        user.Permissions.Add(new Permission(PermissionKind.EnableAllFolders, true));
        user.Preferences.Add(new Preference(PreferenceKind.BlockedTags, "gore"));
        change?.Invoke(user);
        return user;
    }

    /// <summary>What one server start says of the account.</summary>
    private static string Account(User? user)
    {
        var live = new LiveState();
        live.Start("1.0-build1", new PluginConfiguration());
        return live.Answers("a1", () => user is null ? null : MediaTagsApi.TagCache.AccessFingerprint(user)).Split('.')[^1];
    }

    [Fact]
    public void AnotherServerStartSaysTheSameOfAnUnchangedAccount()
    {
        Assert.Equal(Account(Account()), Account(Account(user => user.LastActivityDate = DateTime.UtcNow)));
        Assert.Matches("^[0-9a-f]{16}$", Account(Account()));
    }

    [Fact]
    public void AnAccountThatMaySeeSomethingElseIsToldApartAcrossARestart()
    {
        var before = Account(Account());
        Assert.NotEqual(before, Account(Account(user => user.MaxParentalRatingScore = 10)));
        Assert.NotEqual(before, Account(Account(user => user.Permissions.First().Value = false)));
        Assert.NotEqual(before, Account(Account(user => user.Preferences.First().Value = "gore|war")));
    }

    [Fact]
    public void AnAccountThatCannotBeReadIsNoneOfThem() => Assert.NotEqual(Account(Account()), Account((User?)null));
}
