using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// #1181: the Requests tab badge. Only people who can approve get a number, from Seerr's own count.
[Collection("Plugin singleton")]
public class ApiPendingRequestCountTests
{
    private const string CountPath = "/api/v1/request/count";

    private static SeerrFixture PendingCountSeerr(JellyseerrPermission permissions, Func<HttpResponseMessage>? count = null, Action<IUserManager>? users = null)
    {
        var f = new SeerrFixture((_, manager) => { users?.Invoke(manager); return []; }) { Permissions = permissions };
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsTabBadgeEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = false;
        f.Reply = request => request.RequestUri!.AbsolutePath == CountPath
            ? (count?.Invoke() ?? Pending(7))
            : IntegrationTransport.Response("{}", 404);
        return f;
    }

    private static HttpResponseMessage Pending(int count) => IntegrationTransport.Response("{\"total\":40,\"pending\":" + count + ",\"approved\":3}");

    private static (bool? CanApprove, int? Count) PendingCount(IActionResult result)
    {
        var json = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        var count = json.GetProperty("count");
        var can = json.GetProperty("canApprove");
        return (can.ValueKind == JsonValueKind.Null ? null : can.GetBoolean(), count.ValueKind == JsonValueKind.Null ? null : count.GetInt32());
    }

    private static async Task<(bool? CanApprove, int? Count)> Ask(SeerrFixture f, Guid? user = null, bool admin = false)
        => PendingCount(await f.NewDownloads(user ?? f.UserId, admin).GetPendingRequestCount());

    private static int TimesCounted(SeerrFixture f) => f.Calls.Count(c => c.Path == CountPath);

    // A manager who is not a Jellyfin admin only gets the number while the Requests page would list every request for them.
    [Theory]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, false, false, true, 7)]
    [InlineData(JellyseerrPermission.ADMIN, false, false, true, 7)]
    [InlineData(JellyseerrPermission.REQUEST, true, true, true, 7)]
    [InlineData(JellyseerrPermission.MANAGE_REQUESTS, false, true, false, 0)]
    [InlineData(JellyseerrPermission.REQUEST, false, false, false, 0)]
    [InlineData(JellyseerrPermission.REQUEST_VIEW, false, false, false, 0)]
    public async Task PendingCountIsOnlyForPeopleWhoCanApprove(JellyseerrPermission permissions, bool jellyfinAdmin, bool filterByUserRequests, bool canApprove, int count)
    {
        using var f = PendingCountSeerr(permissions);
        f.Plugin.Plugin.Configuration.DownloadsFilterByUserRequests = filterByUserRequests;
        Assert.Equal(((bool?)canApprove, (int?)count), await Ask(f, admin: jellyfinAdmin));
        // Someone who cannot approve costs Seerr nothing.
        Assert.Equal(canApprove ? 1 : 0, TimesCounted(f));
    }

    // With the count, the page or Seerr switched off, Seerr is not even asked who the caller is.
    [Theory]
    [InlineData("count")]
    [InlineData("page")]
    [InlineData("seerr")]
    [InlineData("address")]
    public async Task PendingCountIsOffUnlessTheAdminTurnedItOn(string off)
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        var config = f.Plugin.Plugin.Configuration;
        if (off == "count") config.DownloadsTabBadgeEnabled = false;
        if (off == "page") config.DownloadsPageEnabled = false;
        if (off == "seerr") config.JellyseerrEnabled = false;
        if (off == "address") config.JellyseerrUrls = "";
        Assert.Equal(((bool?)false, (int?)0), await Ask(f, admin: true));
        Assert.Empty(f.Calls);
    }

    [Fact]
    public void BothSettingsAreOffByDefault()
    {
        var config = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration();
        Assert.False(config.DownloadsTabBadgeEnabled);
        Assert.False(config.DownloadsTabBadgeAccent);
    }

    [Theory]
    [InlineData("{\"message\":\"down\"}", 500, "application/json")]
    [InlineData("<html>", 200, "text/html")]
    [InlineData("{\"total\":40}", 200, "application/json")]
    [InlineData("{\"pending\":null}", 200, "application/json")]
    [InlineData("{\"pending\":-1}", 200, "application/json")]
    [InlineData("[]", 200, "application/json")]
    [InlineData("{", 200, "application/json")]
    public async Task PendingCountIsUnknownNotZeroWhenSeerrIsDown(string body, int status, string type)
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => IntegrationTransport.Response(body, status, type));
        Assert.Equal(((bool?)true, (int?)null), await Ask(f));
        // Not kept: the next poll asks again.
        Assert.Equal(((bool?)true, (int?)null), await Ask(f));
        Assert.Equal(2, TimesCounted(f));
    }

    [Fact]
    public async Task TheNextAddressIsAskedWhenTheFirstGivesNoCount()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid\nhttp://second.invalid/";
        f.Reply = request => request.RequestUri!.Host == "first.invalid" ? throw new HttpRequestException("refused") : Pending(3);
        Assert.Equal(((bool?)true, (int?)3), await Ask(f));
    }

    [Fact]
    public async Task PendingCountIsKeptBrieflyForEveryApproverAndDroppedWithTheUserCaches()
    {
        var pending = 7;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => Pending(pending));
        Assert.Equal(((bool?)true, (int?)7), await Ask(f));
        pending = 9;
        Assert.Equal(((bool?)true, (int?)7), await Ask(f, f.OtherUserId));
        Assert.Equal(1, TimesCounted(f));
        SeerrCaches.ClearUserCaches();
        Assert.Equal(((bool?)true, (int?)9), await Ask(f));
    }

    [Fact]
    public async Task PendingCountIsKeptForTwentySeconds()
    {
        var clock = new Clock();
        SeerrPendingRequestCount.Clock = clock;
        try
        {
            var pending = 7;
            using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => Pending(pending));
            await Ask(f);
            pending = 9;
            clock.Passed = TimeSpan.FromSeconds(19);
            Assert.Equal(7, (await Ask(f)).Count);
            clock.Passed = TimeSpan.FromSeconds(20);
            Assert.Equal(9, (await Ask(f)).Count);
        }
        finally
        {
            SeerrPendingRequestCount.Clock = TimeProvider.System;
        }
    }

    // The count an approver's poll left behind is not for the next caller who may not approve.
    [Fact]
    public async Task AKeptCountIsNotGivenToSomeoneWhoCannotApprove()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.REQUEST);
        Assert.Equal(((bool?)true, (int?)7), await Ask(f, admin: true));
        Assert.Equal(((bool?)false, (int?)0), await Ask(f, f.OtherUserId));
        Assert.Equal(1, TimesCounted(f));
    }

    // The Requests page leaves out what a rating limit hides, and Seerr's total would give the number away.
    [Fact]
    public async Task AManagerWithARatingLimitGetsNoNumber()
    {
        IUserManager? users = null;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, users: manager => users = manager);
        var limited = new User("limited", "default", "default") { Id = f.UserId, MaxParentalRatingScore = 10 };
        Mock.Get(users!).Setup(u => u.GetUserById(f.UserId)).Returns(limited);
        Assert.Equal(((bool?)false, (int?)0), await Ask(f));
        Assert.Equal(0, TimesCounted(f));
    }

    [Fact]
    public async Task PendingCountIsUnknownNotNoWhenTheSeerrUserCannotBeFound()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        Assert.Equal(((bool?)null, (int?)0), await Ask(f, Guid.NewGuid()));
        Assert.Equal(0, TimesCounted(f));
        // A badge that is only looked at makes no account in Seerr.
        Assert.DoesNotContain(f.Calls, c => c.Method != "GET");
    }

    // Seerr's user list could not be read: neither who may approve nor a number is known.
    [Fact]
    public async Task NothingIsKnownWhenSeerrsUsersCannotBeRead()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        f.OnUserList = () => throw new HttpRequestException("refused");
        Assert.Equal(((bool?)null, (int?)null), await Ask(f));
    }

    // Somebody was found to be an approver at the former Seerr, and before their count is read another address is saved, whose
    // approvers have asked already.
    [Fact]
    public async Task AKeptCountIsOnlyForWhoeverMaySeeItAtThatSeerr()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        f.Reply = request => Pending(request.RequestUri!.Host == "former.invalid" ? 3 : 9);
        var former = new Jellyfin.Plugin.JellyfinEnhanced.Configuration.PluginConfiguration { JellyseerrUrls = "http://former.invalid", JellyseerrApiKey = "test-secret" };
        var before = SeerrPendingRequestCount.Generation;
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        Assert.Equal(9, (await Ask(f)).Count);
        Assert.Equal(3, await SeerrPendingRequestCount.ReadAsync(f.Transport, former, before, f.Plugin.Core.Logger, default));
        Assert.Equal(9, (await Ask(f)).Count);
        Assert.Equal(2, TimesCounted(f));
    }

    // Seerr's settings are replaced while the count of the former Seerr is on its way.
    [Fact]
    public async Task ACountFromBeforeASaveIsNotKept()
    {
        var pending = 7;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () =>
        {
            if (pending == 7) SeerrCaches.ClearAllSeerrCachesOnConfigChange();
            return Pending(pending);
        });
        await Ask(f);
        pending = 2;
        Assert.Equal(((bool?)true, (int?)2), await Ask(f));
    }

    [Theory]
    [InlineData("approve", 200)]
    [InlineData("decline", 200)]
    [InlineData("remove", 200)]
    // Seerr took it and answered nothing usable: it may have been done all the same.
    [InlineData("approve", 502)]
    [InlineData("remove", 502)]
    public async Task ApprovingDecliningOrRemovingDropsTheKeptCountSoTheBadgeRecountsAtOnce(string action, int outcome)
    {
        var pending = 7;
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS, () => Pending(pending));
        var baseReply = f.Reply;
        f.Reply = request => request.RequestUri!.AbsolutePath == CountPath ? baseReply(request)
            : request.Method != HttpMethod.Get && outcome == 502 ? IntegrationTransport.Response("<html>", 200, "text/html")
            : IntegrationTransport.Response("{\"id\":5,\"type\":\"movie\",\"requestedBy\":{\"id\":38}}");
        Assert.Equal(((bool?)true, (int?)7), await Ask(f));
        pending = 6;
        var controller = f.NewDownloads(f.UserId);
        controller.Request.Path = $"/JellyfinEnhanced/arr/requests/5/{action}";
        Assert.Equal(outcome, Status(action == "remove" ? await controller.RemoveRequest(5) : await controller.ActOnRequest(5)));
        Assert.Equal(((bool?)true, (int?)6), await Ask(f));
    }

    [Fact]
    public async Task ACallerWhoWentAwayIsNotAFailureOfSeerr()
    {
        using var f = PendingCountSeerr(JellyseerrPermission.MANAGE_REQUESTS);
        using var gone = new CancellationTokenSource();
        f.ReplyAsync = async (_, ct) =>
        {
            await gone.CancelAsync();
            ct.ThrowIfCancellationRequested();
            return Pending(7);
        };
        var controller = f.NewDownloads(f.UserId);
        controller.HttpContext.RequestAborted = gone.Token;
        Assert.Equal(499, Status(await controller.GetPendingRequestCount()));
    }

    private sealed class Clock : TimeProvider
    {
        public TimeSpan Passed { get; set; }

        public override long TimestampFrequency => TimeSpan.TicksPerSecond;

        public override long GetTimestamp() => Passed.Ticks;
    }
}
