using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Session;
using Microsoft.Extensions.Hosting;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Platform.Services
{
    /// <summary>
    /// Tells open pages over Jellyfin's own socket that they are out of date (docs/rewrite/live.md). The message is
    /// Jellyfin's keep-alive, which every client ignores, with the receiving user's stamp in it. It goes only to the devices
    /// that opened a page of JE, so an app that reads such a message more strictly never gets one.
    /// </summary>
    public sealed class LivePushService : IHostedService, IDisposable
    {
        /// <summary>An administrator's page saves field by field: what is saved together is told once.</summary>
        internal static readonly TimeSpan Settle = TimeSpan.FromMilliseconds(400);

        private readonly ISessionManager _sessions;
        private readonly UserConfigurationManager _users;
        private readonly Logger _logger;
        private readonly LiveState _live;
        private readonly ITimer _timer;
        private readonly object _gate = new();
        private readonly HashSet<string> _waiting = new(StringComparer.Ordinal);
        private bool _everybody;
        private JellyfinEnhanced? _plugin;

        public LivePushService(ISessionManager sessions, UserConfigurationManager users, Logger logger)
            : this(sessions, users, logger, LiveState.Current, TimeProvider.System)
        {
        }

        internal LivePushService(ISessionManager sessions, UserConfigurationManager users, Logger logger, LiveState live, TimeProvider clock)
        {
            _sessions = sessions;
            _users = users;
            _logger = logger;
            _live = live;
            _timer = clock.CreateTimer(_ => _ = SendAsync(), null, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
        }

        public Task StartAsync(CancellationToken cancellationToken)
        {
            _live.Changed += OnChanged;
            _users.UserConfigurationSaved += OnUserSaved;
            _sessions.SessionControllerConnected += OnConnected;
            _plugin = JellyfinEnhanced.Instance;
            if (_plugin is not null)
            {
                _live.Start(_plugin.ScriptCacheKey, _plugin.Configuration);
                _plugin.ConfigurationChanged += OnConfigurationSaved;
            }
            return Task.CompletedTask;
        }

        public Task StopAsync(CancellationToken cancellationToken)
        {
            _live.Changed -= OnChanged;
            _users.UserConfigurationSaved -= OnUserSaved;
            _sessions.SessionControllerConnected -= OnConnected;
            if (_plugin is not null) _plugin.ConfigurationChanged -= OnConfigurationSaved;
            _timer.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            return Task.CompletedTask;
        }

        public void Dispose() => _timer.Dispose();

        private void OnUserSaved(string userId, string fileName) => _live.UserFileSaved(userId, fileName);

        // Inside the save: nothing here may make it fail.
        private void OnConfigurationSaved(object? sender, MediaBrowser.Model.Plugins.BasePluginConfiguration saved)
        {
            try
            {
                if (saved is PluginConfiguration configuration) _live.ConfigurationSaved(configuration);
            }
            catch (Exception ex)
            {
                _logger.Warning($"[LivePush] Could not tell open pages about the new settings: {ex.Message}");
            }
        }

        /// <summary>
        /// A page shows what it was answered before its connection was there, and nobody could tell it what was saved in between.
        /// So each connection begins with the stamp of now: the page compares, and asks only when it is behind.
        /// </summary>
        private void OnConnected(object? sender, SessionEventArgs e)
        {
            var session = e.SessionInfo;
            if (_live.IsOpen(session.DeviceId)) _ = TellAsync(session.DeviceId, new LiveMessage { JeLive = _live.For(session.UserId.ToString("N")) });
        }

        private void OnChanged(string? userId)
        {
            lock (_gate)
            {
                // The first change of a burst sets the moment; what comes until then goes with it.
                if (!_everybody && _waiting.Count == 0) _timer.Change(Settle, Timeout.InfiniteTimeSpan);
                if (userId is null) _everybody = true;
                else _waiting.Add(userId);
            }
        }

        internal async Task SendAsync()
        {
            bool everybody;
            HashSet<string> users;
            lock (_gate)
            {
                everybody = _everybody;
                users = new(_waiting, StringComparer.Ordinal);
                _everybody = false;
                _waiting.Clear();
            }
            try
            {
                var open = _sessions.Sessions.Where(s => !string.IsNullOrEmpty(s.DeviceId)).Select(s => (s.DeviceId, User: s.UserId.ToString("N"))).Distinct().ToList();
                _live.Forget(open.Select(s => s.DeviceId).ToHashSet(StringComparer.Ordinal));
                await Task.WhenAll(open.Where(s => _live.IsOpen(s.DeviceId) && (everybody || users.Contains(s.User)))
                    .Select(s => TellAsync(s.DeviceId, new LiveMessage { JeLive = _live.For(s.User) }))).ConfigureAwait(false);
            }
            catch (Exception ex)
            {
                _logger.Debug($"[LivePush] Could not tell open pages about a change: {ex.Message}");
            }
        }

        private async Task TellAsync(string device, LiveMessage message)
        {
            // A page this does not reach looks by itself when it is shown, moves on or connects again.
            try { await _sessions.SendMessageToUserDeviceSessions(device, SessionMessageType.KeepAlive, message, CancellationToken.None).ConfigureAwait(false); }
            catch (Exception ex) { _logger.Debug($"[LivePush] A device was not reached: {ex.Message}"); }
        }
    }

    /// <summary>What a page finds in the message: the stamp of the user signed in there.</summary>
    public sealed class LiveMessage
    {
        public required string JeLive { get; init; }
    }
}
