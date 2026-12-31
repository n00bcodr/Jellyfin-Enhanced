using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;

namespace JE.Tests.Features.Platform;

// Open pages hear over Jellyfin's socket THAT something changed (docs/rewrite/live.md): the message is a keep-alive with the
// receiver's own stamp in it, sent only to devices that opened JE.
[Collection("Plugin singleton")]
public sealed class LivePushServiceTests : IDisposable
{
    private static readonly Guid Alice = Guid.Parse("11111111-1111-1111-1111-111111111111"), Bob = Guid.Parse("22222222-2222-2222-2222-222222222222");
    private readonly ApiPluginFixture _fixture = new();
    private readonly Mock<ISessionManager> _sessions = new();
    private readonly VirtualClock _clock = new(DateTimeOffset.UnixEpoch);
    private readonly LiveState _live = new();
    private readonly List<(string Device, SessionMessageType Type, string Stamp)> _sent = [];
    private readonly LivePushService _push;

    public LivePushServiceTests()
    {
        _sessions.SetupGet(s => s.Sessions).Returns(new[] { Session("alice-pc", Alice), Session("bob-tv", Bob), Session("bob-app", Bob) });
        _sessions.Setup(s => s.SendMessageToUserDeviceSessions(It.IsAny<string>(), It.IsAny<SessionMessageType>(), It.IsAny<LiveMessage>(), It.IsAny<CancellationToken>()))
            .Callback((string device, SessionMessageType type, LiveMessage message, CancellationToken _) => _sent.Add((device, type, message.JeLive)))
            .Returns(Task.CompletedTask);
        _push = new LivePushService(_sessions.Object, _fixture.Core.Manager, _fixture.Core.Logger, _live, _clock);
        _push.StartAsync(CancellationToken.None).GetAwaiter().GetResult();
        _live.Opened("alice-pc");
        _live.Opened("bob-tv");
    }

    public void Dispose()
    {
        _push.StopAsync(CancellationToken.None).GetAwaiter().GetResult();
        _push.Dispose();
        _fixture.Dispose();
    }

    private SessionInfo Session(string device, Guid user) => new(_sessions.Object, NullLogger.Instance) { DeviceId = device, UserId = user };

    [Fact]
    public void AnAdministratorsChangeReachesEveryOpenPageWithItsOwnStampAndNoOtherClient()
    {
        _fixture.Plugin.UpdateConfiguration(new PluginConfiguration { QualityTagsEnabled = !_fixture.Plugin.Configuration.QualityTagsEnabled });
        Assert.Empty(_sent);

        _clock.Advance(LivePushService.Settle);

        Assert.Equal(["alice-pc", "bob-tv"], _sent.Select(s => s.Device).Order());
        Assert.All(_sent, s => Assert.Equal(SessionMessageType.KeepAlive, s.Type));
        Assert.Equal(_live.For(Alice.ToString("N")), _sent.Single(s => s.Device == "alice-pc").Stamp);
    }

    [Fact]
    public void AUsersOwnChangeReachesOnlyTheirDevices()
    {
        _fixture.Core.Manager.SaveUserConfiguration(Bob.ToString("N"), "shortcuts.json", new UserShortcuts());

        _clock.Advance(LivePushService.Settle);

        Assert.Equal("bob-tv", Assert.Single(_sent).Device);
    }

    [Fact]
    public void ABurstOfChangesIsToldOnce()
    {
        for (var i = 0; i < 5; i++) _live.EverybodyChanged();
        _live.UserChanged(Alice.ToString("N"));

        _clock.Advance(LivePushService.Settle);
        _clock.Advance(LivePushService.Settle);

        Assert.Equal(2, _sent.Count);
    }

    [Fact]
    public void APageThatBeginsWhileSomethingElseIsSavedHearsOfTheNextChange()
    {
        // It has asked for what it shows; its session begins with its socket, a moment later.
        _live.Opened("alice-phone");
        _live.EverybodyChanged();
        _clock.Advance(LivePushService.Settle);
        _sent.Clear();
        _sessions.SetupGet(s => s.Sessions).Returns(new[] { Session("alice-phone", Alice) });

        _live.EverybodyChanged();
        _clock.Advance(LivePushService.Settle);

        Assert.Equal("alice-phone", Assert.Single(_sent).Device);
    }

    [Theory]
    [InlineData("alice-phone", true)]
    [InlineData("alice-app", false)] // Not a page of JE.
    public void WhatIsSavedBetweenAPagesFirstAnswerAndItsConnectionIsToldAsThatOpens(string device, bool told)
    {
        _live.Opened("alice-phone");
        _live.EverybodyChanged();
        _clock.Advance(LivePushService.Settle);
        _sent.Clear();

        _sessions.Raise(s => s.SessionControllerConnected += null, new SessionEventArgs { SessionInfo = Session(device, Alice) });

        Assert.Equal(told ? [(device, SessionMessageType.KeepAlive, _live.For(Alice.ToString("N")))] : [], _sent);
    }

    [Fact]
    public void ADeviceThatCannotBeReachedKeepsNobodyElseFromHearing()
    {
        _sessions.Setup(s => s.SendMessageToUserDeviceSessions("alice-pc", It.IsAny<SessionMessageType>(), It.IsAny<LiveMessage>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("closed"));
        _live.EverybodyChanged();

        _clock.Advance(LivePushService.Settle);

        Assert.Equal("bob-tv", Assert.Single(_sent).Device);
    }

    [Fact]
    public void TheMessageHoldsTheStampAndNothingElse()
        => Assert.Equal("""{"JeLive":"b,c,u"}""", JsonSerializer.Serialize(new LiveMessage { JeLive = "b,c,u" }));
}
