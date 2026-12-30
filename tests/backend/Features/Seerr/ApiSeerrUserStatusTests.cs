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

    private static string AutoApprove(JsonElement status) => Kinds(status.GetProperty("autoApprove"));

    private static string Kinds(JsonElement kinds)
        => string.Join(",", new[] { "movie", "tv", "movie4k", "tv4k" }.Where(k => kinds.GetProperty(k).GetBoolean()));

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

    // As Seerr 3.5.1 decides on a request (server/entity/MediaRequest.ts): films, series and 4K each have a right of their own,
    // only its administrators need none, and who manages requests is refused like everybody else. For somebody who is no
    // administrator of Jellyfin the proxy wants a right for the regular copy first, also for a request in 4K.
    [Theory]
    [InlineData(JellyseerrPermission.NONE, "", "")]
    [InlineData(JellyseerrPermission.VOTE | JellyseerrPermission.AUTO_APPROVE | JellyseerrPermission.REQUEST_ADVANCED, "", "")]
    [InlineData(JellyseerrPermission.REQUEST, "movie,tv", "movie,tv")]
    [InlineData(JellyseerrPermission.REQUEST_MOVIE, "movie", "movie")]
    [InlineData(JellyseerrPermission.REQUEST_TV, "tv", "tv")]
    [InlineData(JellyseerrPermission.REQUEST | JellyseerrPermission.REQUEST_4K, "movie,tv,movie4k,tv4k", "movie,tv,movie4k,tv4k")]
    [InlineData(JellyseerrPermission.REQUEST_TV | JellyseerrPermission.REQUEST_4K_MOVIE, "tv,movie4k", "tv,movie4k")]
    [InlineData(JellyseerrPermission.REQUEST_MOVIE | JellyseerrPermission.REQUEST_4K_TV, "movie,tv4k", "movie,tv4k")]
    [InlineData(JellyseerrPermission.REQUEST_4K, "", "movie4k,tv4k")]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS | JellyseerrPermission.MANAGE_USERS, "", "")]
    [InlineData(JellyseerrPermission.ADMIN, "movie,tv,movie4k,tv4k", "movie,tv,movie4k,tv4k")]
    public async Task TheStatusSaysWhichRequestsAreTaken(JellyseerrPermission permissions, string viewer, string administrator)
    {
        foreach (var (admin, expected) in new[] { (false, viewer), (true, administrator) })
        {
            using var f = new SeerrFixture { Permissions = permissions };
            f.SetUser(f.UserId, admin);
            Assert.Equal(expected, Kinds((await Status(f)).GetProperty("canRequest")));
            // The second answer comes from the user caches (the path the page-load bootstrap shares).
            Assert.Equal(expected, Kinds((await Status(f)).GetProperty("canRequest")));
        }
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
        Assert.False(status.TryGetProperty("canRequest", out _));
    }
}
