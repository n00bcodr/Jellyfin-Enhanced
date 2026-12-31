using System;
using System.Collections.Generic;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Net;
using MediaBrowser.Controller.Net.WebSocketMessages;
using MediaBrowser.Model.Dto;
using MediaBrowser.Model.Session;
using Microsoft.AspNetCore.Http;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.SpoilerGuard.Services
{
    // Jellyfin pushes the session list over its web socket too ("Sessions" messages: the dashboard's devices, the remote
    // control bar), as full items and not through MVC. It hands every incoming message to all listeners in the order they
    // are registered, as one object, and answers a "SessionsStart" over the connection that object names. This listener is
    // registered before Jellyfin's own and puts a connection there that sends the list as GET /Sessions shows it.
    public sealed class SpoilerLiveSessionListener : IWebSocketListener
    {
        // "SessionsStop" must name the connection "SessionsStart" named.
        private readonly ConditionalWeakTable<IWebSocketConnection, IWebSocketConnection> _guarded = [];
        private readonly SpoilerFieldStripFilter _strip;

        public SpoilerLiveSessionListener(SpoilerFieldStripFilter strip) => _strip = strip;

        public Task ProcessMessageAsync(WebSocketMessageInfo message)
        {
            if (message is not { MessageType: SessionMessageType.SessionsStart or SessionMessageType.SessionsStop, Connection: { } connection and not GuardedConnection }) return Task.CompletedTask;
            try
            {
                if (connection.AuthorizationInfo?.User is { } user) message.Connection = _guarded.GetValue(connection, plain => GuardedConnection.Of(plain, _strip, user.Id));
            }
            catch (Exception ex)
            {
                // Thrown on, it would keep the message from every listener after this one, Jellyfin's own among them.
                _strip.LiveListNotGuarded(ex);
            }

            return Task.CompletedTask;
        }

        public Task ProcessWebSocketConnectedAsync(IWebSocketConnection connection, HttpContext httpContext) => Task.CompletedTask;

        // Everything goes to the plain connection. A proxy and not a class with the interface's members written out: such a
        // class no longer loads once Jellyfin adds a member, and with it would go every live update of the server.
        internal class GuardedConnection : DispatchProxy
        {
            private IWebSocketConnection _plain = null!;
            private SpoilerFieldStripFilter _strip = null!;
            private Guid _userId;

            public static IWebSocketConnection Of(IWebSocketConnection plain, SpoilerFieldStripFilter strip, Guid userId)
            {
                var connection = Create<IWebSocketConnection, GuardedConnection>();
                var guard = (GuardedConnection)connection;
                (guard._plain, guard._strip, guard._userId) = (plain, strip, userId);
                return connection;
            }

            protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
            {
                if (args is [OutboundWebSocketMessage<IEnumerable<SessionInfoDto>> { Data: { } sessions } list, ..]) list.Data = _strip.ForLiveConnection(sessions, _userId);
                return targetMethod!.Invoke(_plain, BindingFlags.DoNotWrapExceptions, null, args, null);
            }
        }
    }
}
