using Jellyfin.Plugin.JellyfinEnhanced;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Net.WebSocketMessages;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Session;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using Fixture = JE.Tests.Features.SpoilerGuard.PrivacyFieldFilterTests.Fixture;

namespace JE.Tests.Features.SpoilerGuard;

/// <summary>The session list Jellyfin pushes over its web socket: the dashboard's devices and the remote control bar.</summary>
[Collection("Plugin singleton")]
public class PrivacyLiveSessionTests
{
    private static async Task<(WebSocketMessageInfo Message, IWebSocketConnection Plain, List<object> Sent)> Subscribe(SpoilerLiveSessionListener listener, Guid? user, IWebSocketConnection? on = null, SessionMessageType type = SessionMessageType.SessionsStart)
    {
        var sent = new List<object>();
        if (on == null)
        {
            var connection = new Mock<IWebSocketConnection>();
            connection.SetupGet(c => c.AuthorizationInfo).Returns(new AuthorizationInfo { User = user is { } id ? new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = id } : null });
            connection.Setup(c => c.SendAsync(It.IsAny<OutboundWebSocketMessage<IEnumerable<SessionInfoDto>>>(), It.IsAny<CancellationToken>()))
                .Callback((OutboundWebSocketMessage<IEnumerable<SessionInfoDto>> m, CancellationToken _) => sent.AddRange(m.Data!)).Returns(Task.CompletedTask);
            on = connection.Object;
        }

        var message = new WebSocketMessageInfo { MessageType = type, Data = "0,1500", Connection = on };
        await listener.ProcessMessageAsync(message);
        return (message, on, sent);
    }

    private static Task Push(WebSocketMessageInfo to, params BaseItemDto?[] playing)
        => to.Connection.SendAsync(new OutboundWebSocketMessage<IEnumerable<SessionInfoDto>> { MessageType = SessionMessageType.Sessions, Data = playing.Select(item => new SessionInfoDto { Id = "tv", NowPlayingItem = item, NowViewingItem = item }) }, CancellationToken.None);

    [Fact]
    public async Task AGuardedEpisodePlayingElsewhereIsHiddenFromTheViewersLiveConnectionOnly()
    {
        using var f = new Fixture();
        var listener = new SpoilerLiveSessionListener(f.Filter);
        var (guarded, plain, sent) = await Subscribe(listener, f.User);
        var (other, _, sentToOther) = await Subscribe(listener, Guid.NewGuid());
        var playing = f.Episode();
        playing.UserData = null;
        await Push(guarded, playing, null);
        await Push(other, playing);
        var (hidden, idle, shown) = ((SessionInfoDto)sent[0], (SessionInfoDto)sent[1], (SessionInfoDto)sentToOther[0]);
        Assert.All([hidden.NowPlayingItem!, hidden.NowViewingItem!], item => Assert.Equal("Season 2, Episode 3", item.Name));
        Assert.NotEqual("Secret plot", hidden.NowPlayingItem!.Overview);
        Assert.Null(idle.NowPlayingItem);
        // Every other reader gets the session's own item, as it was.
        Assert.Same(playing, shown.NowPlayingItem);
        Assert.Equal("Secret ending", playing.Name);

        // The end of the subscription names the connection its start named; one nobody signed in to is left alone.
        Assert.Same(guarded.Connection, (await Subscribe(listener, null, plain, SessionMessageType.SessionsStop)).Message.Connection);
        var (anonymous, same, _) = await Subscribe(listener, null);
        Assert.Same(same, anonymous.Connection);
        Assert.Same(plain, (await Subscribe(listener, null, plain, SessionMessageType.ScheduledTasksInfoStart)).Message.Connection);
    }

    [Fact]
    public async Task WhatCannotBeCheckedGoesOutWithoutWhatIsPlaying()
    {
        using var f = new Fixture();
        var (guarded, _, sent) = await Subscribe(new SpoilerLiveSessionListener(f.Filter), f.User);
        f.Library.Setup(l => l.GetItemById(It.IsAny<Guid>())).Throws(new InvalidOperationException("fixture: database is locked"));
        f.Users.Setup(u => u.GetUserById(f.User)).Throws(new InvalidOperationException("fixture: database is locked"));
        var playing = f.Episode();
        playing.UserData = null;
        await Push(guarded, playing);
        Assert.DoesNotContain("Secret", ((SessionInfoDto)sent[0]).NowPlayingItem?.Name ?? string.Empty);
    }

    [Fact]
    public async Task EverythingElseIsThePlainConnections()
    {
        using var f = new Fixture();
        var plain = new Mock<IWebSocketConnection>();
        plain.SetupGet(c => c.AuthorizationInfo).Returns(new AuthorizationInfo { User = new Jellyfin.Database.Implementations.Entities.User("viewer", "default", "default") { Id = f.User } });
        plain.SetupProperty(c => c.LastKeepAliveDate);
        var fault = new System.Net.WebSockets.WebSocketException("fixture: the browser is gone");
        plain.Setup(c => c.SendAsync(It.IsAny<OutboundWebSocketMessage>(), It.IsAny<CancellationToken>())).Throws(fault);
        var (guarded, _, _) = await Subscribe(new SpoilerLiveSessionListener(f.Filter), f.User, plain.Object);
        Assert.NotSame(plain.Object, guarded.Connection);

        guarded.Connection.LastKeepAliveDate = new DateTime(2026, 12, 24, 0, 0, 0, DateTimeKind.Utc);
        Assert.Equal(guarded.Connection.LastKeepAliveDate, plain.Object.LastKeepAliveDate);
        var closed = 0;
        guarded.Connection.Closed += (_, _) => closed++;
        plain.Raise(c => c.Closed += null, EventArgs.Empty);
        Assert.Equal(1, closed);
        // Jellyfin ends a subscription on the exception itself, not on one wrapped around it.
        Assert.Same(fault, await Assert.ThrowsAsync<System.Net.WebSockets.WebSocketException>(() => guarded.Connection.SendAsync(new MediaBrowser.Controller.Net.WebSocketMessages.Outbound.OutboundKeepAliveMessage(), CancellationToken.None)));
    }

    [Fact]
    public async Task AConnectionThatCannotBeGuardedKeepsItsLiveUpdates()
    {
        using var f = new Fixture();
        var broken = new Mock<IWebSocketConnection>();
        broken.SetupGet(c => c.AuthorizationInfo).Throws(new MissingMethodException("fixture: a later Jellyfin"));
        Assert.Same(broken.Object, (await Subscribe(new SpoilerLiveSessionListener(f.Filter), null, broken.Object)).Message.Connection);
    }

    // Jellyfin hands a message to its listeners in the order they are registered; its own answers over the connection it finds there.
    [Fact]
    public void TheGuardSeesASubscriptionBeforeJellyfinDoes()
    {
        var services = new ServiceCollection();
        services.AddSingleton(Mock.Of<IWebSocketListener>());
        new PluginServiceRegistrator().RegisterServices(services, Mock.Of<IServerApplicationHost>());
        Assert.Equal(typeof(SpoilerLiveSessionListener), services.First(d => d.ServiceType == typeof(IWebSocketListener)).ImplementationType);
    }
}
