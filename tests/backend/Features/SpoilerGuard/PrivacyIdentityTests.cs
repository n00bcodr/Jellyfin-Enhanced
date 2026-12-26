using System.Net;
using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Session;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Xunit;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace JE.Tests.Features.SpoilerGuard;

public sealed class PrivacyIdentityTests : IDisposable
{
    private readonly string _directory = Path.Combine(Path.GetTempPath(), "je-identity-" + Guid.NewGuid());
    private readonly Mock<IUserManager> _users = new();
    private readonly Mock<ISessionManager> _sessions = new();
    private readonly SpoilerIdentityService _markers;
    private readonly Logger _logger;
    private readonly RequestIdentityService _identity;
    private static int _ipCounter;
    private readonly IPAddress _ip = IPAddress.Parse("198.18." + (Interlocked.Increment(ref _ipCounter) / 250) + "." + (_ipCounter % 250 + 1));
    private readonly Guid _alice = Guid.NewGuid();
    private readonly Guid _bob = Guid.NewGuid();

    public PrivacyIdentityTests()
    {
        Directory.CreateDirectory(_directory);
        var paths = new Mock<IApplicationPaths>();
        paths.SetupGet(x => x.LogDirectoryPath).Returns(_directory);
        paths.SetupGet(x => x.PluginsPath).Returns(_directory);
        var logger = new Logger(paths.Object, NullLoggerFactory.Instance);
        _logger = logger;
        SetUsers(_alice, _bob);
        _sessions.SetupGet(x => x.Sessions).Returns(Array.Empty<SessionInfo>());
        _markers = new SpoilerIdentityService(_users.Object, logger, paths.Object);
        _identity = new RequestIdentityService(_sessions.Object, _users.Object, _markers, logger);
    }

    private void SetUsers(params Guid[] ids)
    {
        _users.Setup(x => x.GetUsersIds()).Returns(ids);
    }

    private DefaultHttpContext Context() { var context = new DefaultHttpContext(); context.Connection.RemoteIpAddress = _ip; return context; }
    private SessionInfo Session(Guid id, string? endpoint = null) => new(_sessions.Object, NullLogger.Instance) { UserId = id, RemoteEndPoint = endpoint ?? _ip + ":8096" };

    [Fact]
    public void AuthenticatedIdentityOverridesOtherUsersMarkerAndCookie()
    {
        var context = Context();
        context.User = PrivacyPolicyTests.Principal(_alice);
        context.Request.QueryString = new QueryString("?tag=abc-jeu" + _markers.MintMarker(_bob));
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _bob;
        var result = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.Authenticated, result.Confidence);
        Assert.Equal(new[] { _alice }, result.Candidates);
        Assert.Empty(_users.Invocations);
        _sessions.VerifyGet(x => x.Sessions, Times.Never);
    }

    [Theory]
    [InlineData("query")]
    [InlineData("route")]
    [InlineData("etag")]
    [InlineData("weak-etag")]
    public void NativeImageMarkersResolveAcrossSupportedCarriersWithoutSessions(string carrier)
    {
        var context = Context();
        var tag = "abcdef-jeu" + _markers.MintMarker(_bob);
        if (carrier == "query") context.Request.QueryString = new QueryString("?tag=" + tag);
        if (carrier == "route") context.Request.RouteValues["tag"] = tag;
        if (carrier == "etag") context.Request.Headers.IfNoneMatch = "\"" + tag + "\", \"another\"";
        if (carrier == "weak-etag") context.Request.Headers.IfNoneMatch = "W/\"" + tag + "\"";
        var result = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.Marker, result.Confidence);
        Assert.Equal(new[] { _bob }, result.Candidates);
        _sessions.VerifyGet(x => x.Sessions, Times.Never);
    }

    [Fact]
    public void SharedIpRetainsAllDistinctUsersAndCookieOnlySelectsPresentUser()
    {
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_alice), Session(_alice), Session(_bob), Session(Guid.Empty), Session(Guid.NewGuid(), "192.0.2.1:8096") });
        var context = Context();
        var result = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.SharedIpCandidates, result.Confidence);
        Assert.Equal(new[] { _alice, _bob }.Order(), result.Candidates.Order());
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _markers.MintCookie(_bob);
        Assert.Equal(new[] { _bob }, _identity.Resolve(context).Candidates);
        Assert.Equal(IdentityConfidence.Cookie, _identity.Resolve(context).Confidence);
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _markers.MintCookie(Guid.NewGuid());
        Assert.Equal(new[] { _alice, _bob }.Order(), _identity.Resolve(context).Candidates.Order());
    }

    [Fact]
    public void FreshLoginCookieRefreshesCachedSessionScan()
    {
        var sessions = new List<SessionInfo> { Session(_alice) };
        _sessions.SetupGet(x => x.Sessions).Returns(() => sessions);
        var context = Context();
        Assert.Equal(new[] { _alice }, _identity.Resolve(context).Candidates);
        sessions.Add(Session(_bob));
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _markers.MintCookie(_bob);
        var result = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.Cookie, result.Confidence);
        Assert.Equal(new[] { _bob }, result.Candidates);
        _sessions.VerifyGet(x => x.Sessions, Times.Exactly(2));
    }

    [Fact]
    public void RepeatedForgedCookieDoesNotCauseSessionScanStorm()
    {
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_alice) });
        var context = Context();
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _markers.MintCookie(Guid.NewGuid());
        for (var i = 0; i < 20; i++) Assert.Equal(new[] { _alice }, _identity.Resolve(context).Candidates);
        _sessions.VerifyGet(x => x.Sessions, Times.Exactly(2));
    }

    [Fact]
    public void TopologyInvalidationRemovesSingleUserShortcutImmediately()
    {
        SetUsers(_alice);
        var context = Context();
        Assert.Equal(IdentityConfidence.SingleUserServer, _identity.Resolve(context).Confidence);
        SetUsers(_alice, _bob);
        _identity.InvalidateUserTopology();
        Assert.Equal(IdentityConfidence.None, _identity.Resolve(context).Confidence);
    }

    // The second account can be created while a request is counting the users: the count it publishes afterwards
    // is from before the account and must not outlive the event.
    [Fact]
    public async Task ACountTakenBeforeASecondUserIsCreatedIsNotKept()
    {
        Task<bool>? created = null;
        _users.Setup(x => x.GetUsersIds()).Returns(() =>
        {
            var counted = new[] { _alice };
            SetUsers(_alice, _bob);
            created = Until.OnThread(() => { _identity.InvalidateUserTopology(); return true; }, out var creating);
            Until.BlockedOrEnded(creating);
            return counted;
        });
        var context = Context();
        _identity.Resolve(context);
        Assert.True(await created!);
        Assert.Equal(IdentityConfidence.None, _identity.Resolve(context).Confidence);
    }

    // Requests for pictures wait for these answers, and Jellyfin 12 needs more than two seconds to read 200 accounts with
    // everything it knows of them.
    [Fact]
    public void WhoIsAskingIsWorkedOutFromTheUsersIdsAlone()
    {
        var context = Context();
        context.Request.QueryString = new QueryString("?tag=abc-jeu" + _markers.MintMarker(_bob));
        Assert.Equal(new[] { _bob }, _identity.Resolve(context).Candidates);
        Assert.Equal(IdentityConfidence.None, _identity.Resolve(Context()).Confidence);
        _users.Verify(x => x.GetUsersIds(), Times.Exactly(2));
        _users.Verify(x => x.GetUsers(), Times.Never);
    }

    [Fact]
    public void DeletedUserMarkerStopsResolvingAfterTopologyInvalidation()
    {
        var marker = _markers.MintMarker(_bob);
        Assert.True(_markers.TryResolveMarker(marker, out var resolved)); Assert.Equal(_bob, resolved);
        SetUsers(_alice);
        _markers.InvalidateMap();
        Assert.False(_markers.TryResolveMarker(marker, out _));
    }

    [Fact]
    public void SessionFailuresAndMalformedRowsDoNotInventAnIdentity()
    {
        _sessions.SetupGet(x => x.Sessions).Throws(new InvalidOperationException("concurrent enumeration"));
        Assert.Equal(IdentityConfidence.None, _identity.Resolve(Context()).Confidence);
    }

    [Fact]
    public void MappedIpv6AndInvalidRowsPreserveHealthySessionMatches()
    {
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_bob, "invalid endpoint"), Session(_alice, "[::ffff:" + _ip + "]:8096") });
        Assert.Equal(new[] { _alice }, _identity.Resolve(Context()).Candidates);
    }

    [Fact]
    public void ARowThatThrowsIsSkippedWithoutHidingLaterMatches()
    {
        // A null row throws on its first member access, like a corrupt SessionInfo would.
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_bob, "203.0.113.9:8096"), null!, Session(_alice) });
        Assert.Equal(new[] { _alice }, _identity.Resolve(Context()).Candidates);
    }

    // Anyone who can read a user id (the login page lists them) could compute an unkeyed hash of it.
    private static string UnkeyedMarker(Guid userId)
        => Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(userId.ToString("N")))).Substring(0, 12).ToLowerInvariant();

    [Fact]
    public void AMarkerComputedFromAUserIdAloneSelectsNobody()
    {
        var context = Context();
        context.Request.QueryString = new QueryString("?tag=abc-jeu" + UnkeyedMarker(_bob));
        var identity = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.None, identity.Confidence);
        Assert.Empty(identity.Candidates);
    }

    [Fact]
    public void AnOldUnkeyedMarkerFallsBackToTheSessionOnTheRequestIp()
    {
        // A page or TV still holding a marker minted before markers were keyed keeps its user's protection.
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_bob) });
        var context = Context();
        context.Request.QueryString = new QueryString("?tag=abc-jeu" + UnkeyedMarker(_bob));
        var identity = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.SharedIpCandidates, identity.Confidence);
        Assert.Equal(new[] { _bob }, identity.Candidates);
    }

    [Fact]
    public void MarkersAreKeyedWithThePersistedServerSecret()
    {
        Assert.NotEqual(UnkeyedMarker(_alice), _markers.MintMarker(_alice));
        // Another service over the same plugin directory (a restart) mints the same marker...
        var samePaths = new Mock<IApplicationPaths>();
        samePaths.SetupGet(x => x.PluginsPath).Returns(_directory);
        Assert.Equal(_markers.MintMarker(_alice), new SpoilerIdentityService(_users.Object, _logger, samePaths.Object).MintMarker(_alice));
        // ...and a server with its own secret mints a different one for the same user id.
        var otherPaths = new Mock<IApplicationPaths>();
        otherPaths.SetupGet(x => x.PluginsPath).Returns(Path.Combine(_directory, "other-server"));
        Assert.NotEqual(_markers.MintMarker(_alice), new SpoilerIdentityService(_users.Object, _logger, otherPaths.Object).MintMarker(_alice));
    }

    // On one address (a household NAT, a proxy Jellyfin does not know) anyone can send a cookie naming another user id,
    // which the login page lists: only a value the server signed may pick one user out of the address's sessions.
    [Fact]
    public void ACookieNamingAUserIdAloneDoesNotSelectThatUser()
    {
        _sessions.SetupGet(x => x.Sessions).Returns(new[] { Session(_alice), Session(_bob) });
        var context = Context();
        context.Request.Headers.Cookie = "je-spoiler-uid=" + _bob;
        var identity = _identity.Resolve(context);
        Assert.Equal(IdentityConfidence.SharedIpCandidates, identity.Confidence);
        Assert.Equal(new[] { _alice, _bob }.Order(), identity.Candidates.Order());
    }

    [Fact]
    public void MarkersAreStableAndUserSpecific()
    {
        Assert.Matches("^[a-f0-9]{12}$", _markers.MintMarker(_alice));
        Assert.Equal(_markers.MintMarker(_alice), _markers.MintMarker(_alice));
        Assert.NotEqual(_markers.MintMarker(_alice), _markers.MintMarker(_bob));
    }

    [Theory]
    [InlineData(null)] [InlineData("")] [InlineData("-jeu123456789abc")]
    [InlineData("abc-jeu123456789ab")] [InlineData("abc-jeu123456789ABC")]
    [InlineData("abc-jeu123456789abc-extra")]
    [InlineData("0123456789abcdef0123456789abcdef")]
    public void MalformedMarkersCannotResolveAsValidSuffix(string? tag)
        => Assert.False(SpoilerIdentityService.TryParseMarker(tag, out _, out _));

    [Fact]
    public void APlainHexImageTagIsStampedRatherThanMistakenForAMarker()
    {
        // Jellyfin image tags are 32 hex characters; only the "-jeu" sentinel marks a stamped tag.
        const string tag = "0123456789abcdef0123456789abcdef";
        var marker = _markers.MintMarker(_alice);
        var stamped = SpoilerIdentityService.AppendMarker(tag, marker);
        Assert.Equal(tag + "-jeu" + marker, stamped);
        Assert.Equal(stamped, SpoilerIdentityService.AppendMarker(stamped, marker));
    }

    public void Dispose() => Directory.Delete(_directory, true);
}
