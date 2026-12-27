using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Microsoft.AspNetCore.Mvc;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Seerr;

// Upstream a66d70c5 (#1106): jellyseerr/user-status says which of the user's requests Seerr approves without a
// manager (autoApprove), for the request dialogs' "This request will be approved automatically." note.
[Collection("Plugin singleton")]
public class ApiSeerrUserStatusTests
{
    private static async Task<JsonElement> Status(SeerrFixture f)
        => JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(await f.Controller.GetJellyseerrUserStatus()).Value);

    private static string AutoApprove(JsonElement status)
    {
        var a = status.GetProperty("autoApprove");
        return string.Join(",", new[] { "movie", "tv", "movie4k", "tv4k" }.Where(k => a.GetProperty(k).GetBoolean()));
    }

    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, "")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.AUTO_APPROVE, "movie,tv")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.AUTO_APPROVE_MOVIE, "movie")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.AUTO_APPROVE_TV, "tv")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.AUTO_APPROVE_4K, "movie4k,tv4k")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.AUTO_APPROVE_4K_TV, "tv4k")]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, "movie,tv,movie4k,tv4k")]
    [InlineData(JellyseerrPermission.ADMIN, "movie,tv,movie4k,tv4k")]
    public async Task TheStatusSaysWhichRequestsSeerrApprovesOnItsOwn(JellyseerrPermission permissions, string expected)
    {
        using var f = new SeerrFixture { Permissions = permissions };
        var first = await Status(f);
        Assert.Equal("linked", first.GetProperty("reason").GetString());
        Assert.Equal(expected, AutoApprove(first));
        // The second answer comes from the user caches (the path the page-load bootstrap shares): the same.
        Assert.Equal(expected, AutoApprove(await Status(f)));
    }

    [Fact]
    public async Task AJellyfinAdministratorIsAnsweredByTheirSeerrPermissionsNotTheirJellyfinRole()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST };
        f.SetUser(f.UserId, admin: true);
        var status = await Status(f);
        Assert.True(status.GetProperty("canRequestAdvanced").GetBoolean());
        Assert.Equal("", AutoApprove(status));
    }

    [Theory]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.CREATE_ISSUES, false, false)]
    [InlineData(JellyseerrPermission.VIEW_ISSUES, false, true)]
    [InlineData(JellyseerrPermission.MANAGE_ISSUES, false, true)]
    [InlineData(JellyseerrPermission.ADMIN, false, true)]
    [InlineData(JellyseerrPermission.REQUEST, true, false)]
    [InlineData(JellyseerrPermission.CREATE_ISSUES, true, true)]
    public async Task TheStatusSaysWhetherIssuesAreShownToTheUser(JellyseerrPermission permissions, bool admin, bool expected)
    {
        using var f = new SeerrFixture { Permissions = permissions };
        f.SetUser(f.UserId, admin);
        Assert.Equal(expected, (await Status(f)).GetProperty("canViewIssues").GetBoolean());
        // The second answer comes from the user caches.
        Assert.Equal(expected, (await Status(f)).GetProperty("canViewIssues").GetBoolean());
    }

    // Upstream 616ed621: Seerr takes a request in somebody else's name only from who manages both users and requests.
    [Theory]
    [InlineData(JellyseerrPermission.REQUEST, false)]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, false)]
    [InlineData(JellyseerrPermission.MANAGE_USERS, false)]
    [InlineData(JellyseerrPermission.MANAGE_USERS | JellyseerrPermission.MANAGE_REQUESTS, true)]
    [InlineData(JellyseerrPermission.ADMIN, true)]
    public async Task TheStatusSaysWhetherAnAdministratorMayRequestForSomebodyElseInSeerr(JellyseerrPermission permissions, bool expected)
    {
        using var f = new SeerrFixture { Permissions = permissions };
        f.SetUser(f.UserId, admin: true);
        Assert.Equal(expected, (await Status(f)).GetProperty("canSetRequestUser").GetBoolean());
        // The second answer comes from the user caches.
        Assert.Equal(expected, (await Status(f)).GetProperty("canSetRequestUser").GetBoolean());
    }

    // The two caches do not run out together: any Seerr call fills the one of the accounts, only some the one of their numbers.
    [Fact]
    public async Task WhatAnAdministratorMayDoInSeerrIsReadAgainWhenOnlyTheNumberOfTheirAccountIsKept()
    {
        using var f = new SeerrFixture { Permissions = JellyseerrPermission.REQUEST };
        f.SetUser(f.UserId, admin: true);
        await Status(f);
        lock (SeerrCaches._userCacheLock) SeerrCaches._userCache.Clear();
        var status = await Status(f);
        Assert.Equal("27", status.GetProperty("jellyseerrUserId").GetString());
        Assert.Equal(JsonValueKind.False, status.GetProperty("canSetRequestUser").ValueKind);
    }

    // A page keeps which Seerr its request windows were filled in from (#5413).
    [Theory]
    [InlineData("address")]
    [InlineData("key")]
    public async Task TheStatusSaysWhichSeerrItIsOfAndNothingAboutItsAddressOrKey(string saved)
    {
        using var f = new SeerrFixture();
        var first = await f.Seerr();
        Assert.Matches("^[0-9A-F]{16}$", first);
        // The second answer comes from the user caches; somebody else's is of the same Seerr.
        Assert.Equal(first, await f.Seerr());
        f.SetUser(f.OtherUserId);
        Assert.Equal(first, await f.Seerr());

        f.SaveAnother(saved);
        Assert.Matches("^[0-9A-F]{16}$", await f.Seerr());
        Assert.NotEqual(first, await f.Seerr());
    }

    [Fact]
    public async Task AnUnlinkedUserGetsNoAutoApproveClaim()
    {
        using var f = new SeerrFixture();
        f.SetUser(Guid.NewGuid());
        var status = await Status(f);
        Assert.False(status.GetProperty("userFound").GetBoolean());
        Assert.False(status.TryGetProperty("autoApprove", out _));
        Assert.False(status.TryGetProperty("canViewIssues", out _));
        Assert.False(status.TryGetProperty("canSetRequestUser", out _));
    }
}
