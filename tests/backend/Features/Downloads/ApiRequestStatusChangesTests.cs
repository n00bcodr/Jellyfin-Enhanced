using System.Text.Json;
using Jellyfin.Database.Implementations.Entities;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Moq;
using static JE.Tests.Features.Seerr.ApiSeerrTests;

namespace JE.Tests.Features.Downloads;

// #1182: the requester's half of the Requests tab badge. Each row is one of the user's own requests in Seerr's list.
[Collection("Plugin singleton")]
public class ApiRequestStatusChangesTests
{
    private const string OwnRequestList = "/api/v1/request?take=100&skip=0&sort=modified&requestedBy=27";

    private static object OwnRequest(
        int id,
        int status,
        int media,
        string type = "movie",
        int? by = 1,
        bool is4k = false,
        string updated = "2026-12-01T10:00:00.000Z",
        int requestedById = 27,
        string? jellyfinMediaId = null,
        string? jellyfinMediaId4k = null) => new
    {
        id,
        status,
        type,
        is4k,
        updatedAt = updated,
        modifiedBy = by == null ? null : new { id = by },
        requestedBy = new { id = requestedById },
        media = new
        {
            tmdbId = 1000 + id,
            status = is4k ? 1 : media,
            status4k = is4k ? media : 1,
            jellyfinMediaId,
            jellyfinMediaId4k,
        },
    };

    private static SeerrFixture StatusChangesSeerr(
        Func<object[]> requests,
        Func<bool>? down = null,
        Func<SeerrFixture, IUserManager, object[]>? extraServices = null)
    {
        var f = new SeerrFixture(extraServices);
        f.Plugin.Plugin.Configuration.DownloadsPageEnabled = true;
        f.Plugin.Plugin.Configuration.DownloadsStatusBadgeEnabled = true;
        f.Reply = request => down?.Invoke() == true
            ? IntegrationTransport.Response("{\"message\":\"down\"}", 500)
            : request.RequestUri!.PathAndQuery == OwnRequestList
                ? IntegrationTransport.Response(JsonSerializer.Serialize(new { results = requests() }))
                : IntegrationTransport.Response("{}", 404);
        return f;
    }

    private static (bool? Tracked, int? Count) StatusChanges(IActionResult result)
    {
        var json = JsonSerializer.SerializeToElement(Assert.IsType<OkObjectResult>(result).Value);
        var count = json.GetProperty("count");
        var tracked = json.GetProperty("tracked");
        return (
            tracked.ValueKind == JsonValueKind.Null ? null : tracked.GetBoolean(),
            count.ValueKind == JsonValueKind.Null ? null : count.GetInt32());
    }

    private static async Task<int?> ChangeCount(SeerrFixture f, Guid? user = null, bool admin = false)
    {
        var (tracked, count) = StatusChanges(await f.NewDownloads(user ?? f.UserId, admin).GetRequestStatusChanges());
        Assert.True(tracked);
        return count;
    }

    private static async Task OpenRequestsPage(SeerrFixture f, Guid? user = null, bool admin = false)
        => Assert.Equal(((bool?)true, (int?)0), StatusChanges(await f.NewDownloads(user ?? f.UserId, admin).MarkRequestStatusChangesSeen()));

    [Fact]
    public void BothAdminSettingsDefaultOffAndUserSettingDefaultsOn()
    {
        var config = new PluginConfiguration();
        Assert.False(config.DownloadsStatusBadgeEnabled);
        Assert.False(config.DownloadsStatusBadgeAccent);
        Assert.True(new JellyfinEnhancedUserSettings().RequestsStatusBadgeEnabled);
    }

    [Fact]
    public async Task StatusChangesStartAtZeroCountWhatChangedAndClearWhenThePageOpens()
    {
        object[] now = [OwnRequest(1, 1, 2), OwnRequest(2, 1, 2), OwnRequest(3, 2, 3), OwnRequest(4, 5, 5), OwnRequest(5, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        // Existing history is not news.
        Assert.Equal(0, await ChangeCount(f));
        now = [OwnRequest(1, 2, 3), OwnRequest(2, 3, 1), OwnRequest(3, 5, 5), OwnRequest(4, 5, 5), OwnRequest(5, 1, 2)];
        Assert.Equal(3, await ChangeCount(f));
        // Asking does not clear it; opening the page does.
        Assert.Equal(3, await ChangeCount(f));
        await OpenRequestsPage(f);
        Assert.Equal(0, await ChangeCount(f));
        // Approved and then available before the next look is still one request.
        now = [OwnRequest(1, 5, 5), OwnRequest(5, 5, 5)];
        Assert.Equal(2, await ChangeCount(f));
    }

    // Seen as (status, media, modifiedBy) before and after: only an approval, a decline or an arrival by someone else counts.
    [Theory]
    [InlineData("movie", 1, 2, 2, 3, 1, 1)]
    [InlineData("movie", 1, 2, 2, 3, 27, 0)] // approved by the requester
    [InlineData("movie", 1, 2, 3, 1, 27, 0)] // declined by the requester
    [InlineData("movie", 2, 3, 5, 5, 27, 1)] // auto-approved earlier, available now
    [InlineData("movie", 2, 3, 2, 5, 1, 1)] // a Seerr that does not complete requests
    [InlineData("movie", 2, 3, 4, 3, 1, 0)] // failed to reach Radarr: still approved
    [InlineData("movie", 5, 5, 5, 7, 1, 0)] // the file was deleted
    [InlineData("movie", 2, 3, 5, 7, 1, 0)] // completed only because it was deleted
    [InlineData("movie", 5, 5, 2, 3, 1, 0)] // back to approved after a removal
    [InlineData("movie", 5, 7, 5, 2, 1, 0)] // deleted, and somebody asked for it again
    [InlineData("movie", 5, 7, 5, 3, 1, 0)]
    [InlineData("tv", 5, 7, 5, 3, 1, 0)]
    [InlineData("movie", 5, 7, 5, 5, 1, 0)] // back, through the newer request
    [InlineData("tv", 2, 3, 2, 4, 1, 0)] // some episodes are in
    [InlineData("tv", 2, 5, 2, 5, 1, 0)] // the show was available, the new season is not
    [InlineData("tv", 2, 4, 5, 4, 1, 1)] // the requested seasons are all in
    public async Task StatusChangesCountOnlyWhatIsNewsToTheRequester(string type, int status, int media, int newStatus, int newMedia, int by, int count)
    {
        foreach (var is4k in new[] { false, true })
        {
            object[] now = [OwnRequest(1, status, media, type, by, is4k)];
            using var f = StatusChangesSeerr(() => now);
            await OpenRequestsPage(f);
            // A later updatedAt alone (an edit) is not a change of status.
            now = [OwnRequest(1, status, media, type, by, is4k, "2026-12-02T10:00:00.000Z")];
            Assert.Equal(0, await ChangeCount(f));
            now = [OwnRequest(1, newStatus, newMedia, type, by, is4k, "2026-12-02T10:00:00.000Z")];
            Assert.Equal(count, await ChangeCount(f));
        }
    }

    [Fact]
    public async Task StatusChangesOnRequestsMadeSinceSkipAutoApprovalAndOldRowsReturningToTheWindow()
    {
        object[] now = [OwnRequest(50, 1, 2, updated: "2026-12-01T10:00:00.000Z")];
        using var f = StatusChangesSeerr(() => now);
        await OpenRequestsPage(f);
        now =
        [
            OwnRequest(51, 2, 3, by: 27, updated: "2026-12-02T10:00:00.000Z"),   // auto-approved
            OwnRequest(52, 2, 3, by: null, updated: "2026-12-02T10:00:00.000Z"), // nobody is named
            OwnRequest(53, 1, 2, by: null, updated: "2026-12-02T10:00:00.000Z"), // waiting
            OwnRequest(54, 2, 3, by: 1, updated: "2026-12-02T10:00:00.000Z"),    // approved
            OwnRequest(55, 3, 1, by: 1, updated: "2026-12-02T10:00:00.000Z"),    // declined
            OwnRequest(56, 5, 5, by: 27, updated: "2026-12-02T10:00:00.000Z"),   // auto-approved, already here
            OwnRequest(3, 5, 5, updated: "2026-11-01T10:00:00.000Z"),            // old, pulled in as others were removed
        ];
        Assert.Equal(3, await ChangeCount(f));
    }

    [Fact]
    public async Task StatusChangesAreUnknownWhileSeerrIsDownAndNothingIsMarkedSeen()
    {
        var down = false;
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now, () => down);
        await OpenRequestsPage(f);
        now = [OwnRequest(1, 2, 3)];
        down = true;
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).GetRequestStatusChanges()));
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).MarkRequestStatusChangesSeen()));
        down = false;
        Assert.Equal(1, await ChangeCount(f));
    }

    // An answer without a results array must not look like an empty list and wipe the snapshot.
    [Theory]
    [InlineData("{}", 200, "application/json")]
    [InlineData("{\"results\":null}", 200, "application/json")]
    [InlineData("[]", 200, "application/json")]
    [InlineData("<html>", 200, "text/html")]
    [InlineData("{", 200, "application/json")]
    public async Task UnusableSeerrAnswerIsUnknownAndKeepsTheSeenSnapshot(string body, int status, string contentType)
    {
        var broken = false;
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        var okReply = f.Reply;
        f.Reply = request => broken ? IntegrationTransport.Response(body, status, contentType) : okReply(request);
        await OpenRequestsPage(f);
        now = [OwnRequest(1, 2, 3)];
        broken = true;
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).GetRequestStatusChanges()));
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).MarkRequestStatusChangesSeen()));
        broken = false;
        Assert.Equal(1, await ChangeCount(f));
    }

    [Fact]
    public async Task TheNextSeerrAddressIsAskedWhenTheFirstFailsOrAnswersWithoutResults()
    {
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://first.invalid\nhttp://second.invalid/";
        f.Reply = request => request.RequestUri!.Host == "first.invalid"
            ? IntegrationTransport.Response("{}")
            : IntegrationTransport.Response(JsonSerializer.Serialize(new { results = now }));
        Assert.Equal(0, await ChangeCount(f));
        now = [OwnRequest(1, 2, 3)];
        Assert.Equal(1, await ChangeCount(f));
    }

    [Theory]
    [InlineData("count")]
    [InlineData("page")]
    [InlineData("seerr")]
    [InlineData("address")]
    public async Task StatusChangesAreOffUnlessTheAdminTurnedThemOn(string off)
    {
        using var f = StatusChangesSeerr(() => []);
        var config = f.Plugin.Plugin.Configuration;
        if (off == "count") config.DownloadsStatusBadgeEnabled = false;
        if (off == "page") config.DownloadsPageEnabled = false;
        if (off == "seerr") config.JellyseerrEnabled = false;
        if (off == "address") config.JellyseerrUrls = "";
        Assert.Equal(((bool?)false, (int?)0), StatusChanges(await f.NewDownloads(f.UserId, admin: true).GetRequestStatusChanges()));
        Assert.Equal(((bool?)false, (int?)0), StatusChanges(await f.NewDownloads(f.UserId, admin: true).MarkRequestStatusChangesSeen()));
        Assert.Empty(f.Calls);
    }

    [Fact]
    public async Task StatusChangesAreUnknownWithoutASeerrUserAndNeverAutoImport()
    {
        using var f = StatusChangesSeerr(() => []);
        f.Plugin.Plugin.Configuration.JellyseerrAutoImportUsers = true;
        Assert.Equal(((bool?)null, (int?)0), StatusChanges(await f.NewDownloads(Guid.NewGuid()).GetRequestStatusChanges()));
        Assert.DoesNotContain(f.Calls, c => c.Path.StartsWith("/api/v1/request", StringComparison.Ordinal));
        Assert.DoesNotContain(f.Calls, c => c.Method != "GET");
    }

    [Fact]
    public async Task NothingIsKnownWhenSeerrsUserListCannotBeRead()
    {
        using var f = StatusChangesSeerr(() => []);
        f.OnUserList = () => throw new HttpRequestException("refused");
        Assert.Equal(((bool?)null, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).GetRequestStatusChanges()));
    }

    // An administrator sees everyone's requests on the page, but only their own can be news to them.
    [Fact]
    public async Task StatusChangesAskOnlyForTheCallersOwnRequestsAlsoAsAdministrator()
    {
        using var f = StatusChangesSeerr(() => []);
        Assert.Equal(((bool?)true, (int?)0), StatusChanges(await f.NewDownloads(f.UserId, admin: true).GetRequestStatusChanges()));
        Assert.Equal(OwnRequestList, Assert.Single(f.Calls, c => c.Path.StartsWith("/api/v1/request", StringComparison.Ordinal)).Path);
    }

    // Even if Seerr or a proxy ignores requestedBy, other people's rows are dropped before counting or saving.
    [Fact]
    public async Task OtherPeoplesRowsReturnedBySeerrAreLeftOut()
    {
        object[] now = [OwnRequest(1, 1, 2, requestedById: 27), OwnRequest(2, 1, 2, requestedById: 38)];
        using var f = StatusChangesSeerr(() => now);
        Assert.Equal(0, await ChangeCount(f));
        now = [OwnRequest(1, 1, 2, requestedById: 27), OwnRequest(2, 2, 3, requestedById: 38)];
        Assert.Equal(0, await ChangeCount(f));
        var stored = f.Plugin.Core.Manager.ReadUserConfiguration<RequestsSeen>(f.UserId.ToString(), "requests-seen.json");
        Assert.True(stored.States.ContainsKey("1"));
        Assert.False(stored.States.ContainsKey("2"));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("null")]
    [InlineData("{")]
    [InlineData("[]")]
    [InlineData("{\"SeerrUserId\":27,\"States\":null}")]
    public async Task EmptyOrDamagedRequestsSeenFileIsHarmlessAndRecovers(string stored)
    {
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.UserId.ToString("N"), "requests-seen.json");
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, stored);

        // First call recovers cleanly without failing or throwing, and writes a fresh snapshot.
        Assert.Equal(0, await ChangeCount(f));
        now = [OwnRequest(1, 2, 3)];
        Assert.Equal(1, await ChangeCount(f));
        await OpenRequestsPage(f);
        Assert.Equal(0, await ChangeCount(f));
    }

    [Fact]
    public async Task SwitchingSeerrServerRebaselinesEvenWithSameSeerrUserId()
    {
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        Assert.Equal(0, await ChangeCount(f));
        // Switch to another Seerr where the user happens to also have id 27, with an already-available request #1.
        f.Plugin.Plugin.Configuration.JellyseerrUrls = "http://other-seerr.invalid";
        SeerrCaches.ClearAllSeerrCachesOnConfigChange();
        now = [OwnRequest(1, 5, 5)];
        Assert.Equal(0, await ChangeCount(f));
        // Subsequent changes on the new Seerr still count.
        now = [OwnRequest(1, 5, 5), OwnRequest(2, 2, 3, updated: "2026-12-02T10:00:00.000Z")];
        Assert.Equal(1, await ChangeCount(f));
    }

    // A new database counts its requests from one, and its accounts too: the numbers seen before are other requests there. What was
    // decided there since the person last looked is news, what is older was never theirs to miss.
    [Theory]
    [InlineData(27, false)]
    [InlineData(27, true)]
    [InlineData(38, false)]
    public async Task NothingCountsAsSeenInAnotherDatabaseThatWasSeenInTheFormerOne(int numberThere, bool nothingKept)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            object[] now = [OwnRequest(1, 5, 5), OwnRequest(2, 2, 3)];
            using var f = StatusChangesSeerr(() => now);
            f.Plugin.Plugin.Configuration.JellyseerrDisableCache = nothingKept;
            await OpenRequestsPage(f);
            Assert.Equal(0, await ChangeCount(f));

            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-12-02T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodFor);
            f.Number = _ => numberThere;
            f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { results = now }));
            now =
            [
                OwnRequest(1, 2, 3, updated: "2026-12-03T10:00:00.000Z", requestedById: numberThere),
                OwnRequest(2, 1, 2, updated: "2026-12-03T10:00:00.000Z", requestedById: numberThere),
                OwnRequest(3, 5, 5, updated: "2026-11-01T10:00:00.000Z", requestedById: numberThere),
            ];
            Assert.Equal(1, await ChangeCount(f));
            now[1] = OwnRequest(2, 3, 1, updated: "2026-12-04T10:00:00.000Z", requestedById: numberThere);
            Assert.Equal(2, await ChangeCount(f));
            await OpenRequestsPage(f);
            Assert.Equal(0, await ChangeCount(f));
            // Jellyfin starts again: it is the same database as before that.
            SeerrDatabases.Forget();
            Assert.Equal(0, await ChangeCount(f));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // A backup that is put back brings the former database again. What was seen there is no news then: not the newest of it, and not the
    // whole of it either when the page was opened in between, where the person had no requests yet.
    [Theory]
    [InlineData(27, false, 1)]
    [InlineData(27, true, 1)]
    [InlineData(38, false, 1)]
    [InlineData(38, true, 1)]
    [InlineData(27, false, 2)]
    [InlineData(27, true, 2)]
    public async Task WhatWasSeenStaysSeenWhenTheFormerDatabaseIsBack(int numberThere, bool pageOpened, int databasesBetween)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            object[] former = [OwnRequest(1, 5, 5, updated: "2026-10-01T10:00:00.000Z"), OwnRequest(2, 3, 1), OwnRequest(3, 1, 2, updated: "2026-11-01T10:00:00.000Z")];
            var now = former;
            using var f = StatusChangesSeerr(() => now);
            f.Reply = _ => IntegrationTransport.Response(JsonSerializer.Serialize(new { results = now }));
            void Exchange(string firstAccount, int number, object[] requests)
            {
                f.Transport.SeerrDatabase = () => IntegrationTransport.Database(firstAccount);
                f.Number = _ => number;
                now = requests;
                clock.Advance(SeerrDatabases.GoodFor);
            }

            await OpenRequestsPage(f);
            for (var day = 2; day < 2 + databasesBetween; day++)
            {
                Exchange($"2026-12-0{day}T08:00:00.000Z", numberThere, []);
                Assert.Equal(0, await ChangeCount(f));
                if (pageOpened) await OpenRequestsPage(f);
                now = [OwnRequest(2, 3, 1, updated: $"2026-12-0{day}T10:00:00.000Z", requestedById: numberThere)];
                Assert.Equal(1, await ChangeCount(f));
            }

            Exchange("2026-01-01T08:00:00.000Z", 27, former);
            Assert.Equal(0, await ChangeCount(f));
            now = [former[0], former[1], OwnRequest(3, 2, 3, updated: "2026-12-05T10:00:00.000Z")];
            Assert.Equal(1, await ChangeCount(f));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // Without a request seen there is nothing to tell old from new by: it begins as on the first day.
    [Fact]
    public async Task ADatabaseWithAnOldHistoryIsNoNewsToWhoHadSeenNoRequests()
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            object[] now = [];
            using var f = StatusChangesSeerr(() => now);
            await OpenRequestsPage(f);
            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2025-12-02T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodFor);
            now = [OwnRequest(1, 5, 5), OwnRequest(2, 1, 2)];
            Assert.Equal(0, await ChangeCount(f));
            now = [OwnRequest(1, 5, 5), OwnRequest(2, 2, 3)];
            Assert.Equal(1, await ChangeCount(f));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    // An error is no answer to which database it is, and a file from before that was asked does not say either: what was seen stays seen.
    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task WhatWasSeenStaysSeenWhenNobodySaysWhichDatabaseItIs(bool olderFile)
    {
        var clock = new VirtualClock(DateTimeOffset.UnixEpoch);
        SeerrDatabases.Clock = clock;
        try
        {
            object[] now = [OwnRequest(1, 5, 5), OwnRequest(2, 1, 2)];
            using var f = StatusChangesSeerr(() => now);
            await OpenRequestsPage(f);
            if (olderFile)
            {
                var seen = f.Plugin.Core.Manager.ReadUserConfiguration<RequestsSeen>(f.UserId.ToString(), "requests-seen.json");
                var path = Path.Combine(f.Plugin.Core.ConfigRoot, f.UserId.ToString("N"), "requests-seen.json");
                File.WriteAllText(path, JsonSerializer.Serialize(new { seen.SeerrUserId, seen.Seerr, seen.SeenUpTo, seen.States }));
            }
            else
            {
                f.Transport.SeerrDatabase = () => IntegrationTransport.Response("{\"message\":\"down\"}", 500);
            }

            clock.Advance(SeerrDatabases.GoodFor);
            // Back to approved after its file was removed: no approval.
            now = [OwnRequest(1, 2, 3, updated: "2026-12-02T10:00:00.000Z"), OwnRequest(2, 2, 3, updated: "2026-12-02T10:00:00.000Z")];
            Assert.Equal(1, await ChangeCount(f));
            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-01-01T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodFor);
            Assert.Equal(1, await ChangeCount(f));
            // From then on another database is noticed, whether or not the page was opened meanwhile.
            f.Transport.SeerrDatabase = () => IntegrationTransport.Database("2026-12-02T08:00:00.000Z");
            clock.Advance(SeerrDatabases.GoodFor);
            Assert.Equal(2, await ChangeCount(f));
        }
        finally { SeerrDatabases.Clock = TimeProvider.System; }
    }

    [Fact]
    public async Task ACallerWhoWentAwayIsNotAFailureOfSeerr()
    {
        using var f = StatusChangesSeerr(() => []);
        using var gone = new CancellationTokenSource();
        f.ReplyAsync = async (_, ct) =>
        {
            await gone.CancelAsync();
            ct.ThrowIfCancellationRequested();
            return IntegrationTransport.Response("{\"results\":[]}");
        };
        var controller = f.NewDownloads(f.UserId);
        controller.HttpContext.RequestAborted = gone.Token;
        Assert.Equal(499, Status(await controller.GetRequestStatusChanges()));
    }

    [Fact]
    public async Task HiddenTitlesAreLeftOutOfTheCountAndStaySeenWhenUnhiddenLater()
    {
        var openItemId = Guid.NewGuid();
        var hiddenByMediaId = Guid.NewGuid();
        var unopenableMediaId = Guid.NewGuid();
        var user = new User("viewer", "default", "default");
        Mock<ILibraryManager>? library = null;
        object[] now =
        [
            OwnRequest(1, 1, 2, type: "movie"), // tmdbId 1001 — hidden globally by TMDB
            OwnRequest(2, 1, 2, type: "tv"), // tmdbId 1002 — hidden globally by TMDB (movie only? no, tv)
            OwnRequest(3, 1, 2, type: "movie"), // tmdbId 1003 — hidden only in Continue Watching (not global -> still shown on Requests)
            OwnRequest(4, 1, 2, type: "movie", jellyfinMediaId: hiddenByMediaId.ToString("N")), // hidden by Jellyfin item id (openable)
            OwnRequest(5, 1, 2, type: "movie", jellyfinMediaId: unopenableMediaId.ToString("N")), // item id user cannot open -> link hidden on Requests page, so only TMDB could hide it
            OwnRequest(6, 1, 2, type: "movie", jellyfinMediaId: openItemId.ToString("N")), // visible
        ];
        using var f = StatusChangesSeerr(() => now, extraServices: (fx, users) =>
        {
            user.Id = fx.UserId;
            Mock.Get(users).Setup(u => u.GetUserById(fx.UserId)).Returns(user);
            library = new Mock<ILibraryManager>();
            library.Setup(l => l.GetItemIds(It.IsAny<InternalItemsQuery>())).Returns<InternalItemsQuery>(q =>
                (q.ItemIds.Length == 0 ? [hiddenByMediaId, openItemId] : q.ItemIds.Where(id => id == hiddenByMediaId || id == openItemId)).ToList());
            return [library.Object];
        });
        f.Plugin.Plugin.Configuration.HiddenContentEnabled = true;

        var hiddenDoc = new UserHiddenContent
        {
            Settings = new HiddenContentSettings { Enabled = true, FilterRequests = true },
            Items = new Dictionary<string, HiddenContentItem>
            {
                ["tmdb-1001"] = new() { ItemId = "tmdb-1001", TmdbId = "1001", Type = "movie", HideScope = "global" },
                ["tmdb-1002"] = new() { ItemId = "tmdb-1002", TmdbId = "1002", Type = "Series", HideScope = "global" },
                ["tmdb-1003"] = new() { ItemId = "tmdb-1003", TmdbId = "1003", Type = "movie", HideScope = "continuewatching" },
                [hiddenByMediaId.ToString("D")] = new() { ItemId = hiddenByMediaId.ToString("D"), Type = "Movie", HideScope = "global" },
                [unopenableMediaId.ToString("D")] = new() { ItemId = unopenableMediaId.ToString("D"), Type = "Movie", HideScope = "global" },
            },
        };
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString(), "hidden-content.json", hiddenDoc);

        Assert.Equal(0, await ChangeCount(f));

        // All 6 requests are approved. #1 (tmdb movie), #2 (tmdb tv), #4 (openable library item) are hidden on Requests;
        // #3 (continuewatching scope), #5 (unopenable library item), #6 (visible) are shown -> 3.
        now =
        [
            OwnRequest(1, 2, 3, type: "movie"),
            OwnRequest(2, 2, 3, type: "tv"),
            OwnRequest(3, 2, 3, type: "movie"),
            OwnRequest(4, 2, 3, type: "movie", jellyfinMediaId: hiddenByMediaId.ToString("N")),
            OwnRequest(5, 2, 3, type: "movie", jellyfinMediaId: unopenableMediaId.ToString("N")),
            OwnRequest(6, 2, 3, type: "movie", jellyfinMediaId: openItemId.ToString("N")),
        ];
        Assert.Equal(3, await ChangeCount(f));

        // Turning FilterRequests off shows all 6.
        hiddenDoc.Settings.FilterRequests = false;
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString(), "hidden-content.json", hiddenDoc);
        Assert.Equal(6, await ChangeCount(f));

        // Turning it back on, opening the Requests page, then unhiding everything: nothing counts because all 6 were recorded in MarkSeen.
        hiddenDoc.Settings.FilterRequests = true;
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString(), "hidden-content.json", hiddenDoc);
        await OpenRequestsPage(f);
        hiddenDoc.Items.Clear();
        f.Plugin.Core.Manager.SaveUserConfiguration(f.UserId.ToString(), "hidden-content.json", hiddenDoc);
        Assert.Equal(0, await ChangeCount(f));
    }

    [Fact]
    public async Task UnreadableHiddenContentFailsClosedWhenHiddenContentIsEnabled()
    {
        object[] now = [OwnRequest(1, 1, 2)];
        using var f = StatusChangesSeerr(() => now);
        f.Plugin.Plugin.Configuration.HiddenContentEnabled = true;
        Assert.Equal(0, await ChangeCount(f));

        var hcPath = Path.Combine(f.Plugin.Core.ConfigRoot, f.UserId.ToString("N"), "hidden-content.json");
        Directory.CreateDirectory(Path.GetDirectoryName(hcPath)!);
        File.WriteAllText(hcPath, "{corrupt");

        now = [OwnRequest(1, 2, 3)];
        Assert.Equal(((bool?)true, (int?)null), StatusChanges(await f.NewDownloads(f.UserId).GetRequestStatusChanges()));
    }
}
