using System;
using System.Collections.Generic;
using System.Linq;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using MediaBrowser.Controller.Session;
using MediaBrowser.Model.Dto;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Sessions
{
    /// <summary>
    /// The active-streams session list, shared by GET active-streams/sessions (Chrome) and the bootstrap payload
    /// (Platform). Moved verbatim from the controller in restructure S2.6. It never reads the request's user: the
    /// caller applies <see cref="MayRead"/> first and passes <c>isAdmin</c>.
    /// </summary>
    public class ActiveSessionsService
    {
        private readonly ISessionManager _sessionManager;

        public ActiveSessionsService(ISessionManager sessionManager)
        {
            _sessionManager = sessionManager;
        }

        /// <summary>
        /// Whether a user may read the session list: Active Streams is on, and they are an administrator, it is open
        /// to everyone, or they are a trusted user. The one gate for the route and for the bootstrap payload.
        /// </summary>
        public static bool MayRead(PluginConfiguration config, bool isAdmin, Guid userId)
            => config.ActiveStreamsEnabled
               && (isAdmin || config.ActiveStreamsAllUsers || config.IsTrustedUser(userId));

        /// <summary>
        /// The now-playing sessions as GET active-streams/sessions returns them
        /// (client IPs only for admins). Callers apply <see cref="MayRead"/> first.
        /// <paramref name="spoilerGuards"/> is the caller's Spoiler Guard: an episode
        /// title it hides is named as Jellyfin's own session list names it for them, and a guarded title's pictures have
        /// versions of their own.
        /// </summary>
        public List<object> BuildActiveSessionList(bool isAdmin, SpoilerSeerrRedactor.GuardedRows? spoilerGuards = null)
        {
            var sessions = _sessionManager.Sessions
                .Where(s => s.NowPlayingItem != null)
                .Select(s => new
                {
                    UserId = s.UserId,
                    UserName = s.UserName,
                    UserHasPrimaryImage = s.UserPrimaryImageTag != null,
                    Client = s.Client,
                    DeviceName = s.DeviceName,
                    // IP only for admins
                    RemoteEndPoint = isAdmin ? s.RemoteEndPoint : null,
                    LastActivityDate = s.LastActivityDate,
                    NowPlayingItem = s.NowPlayingItem == null ? null : new
                    {
                        Id = s.NowPlayingItem.Id.ToString("N"),
                        Type = s.NowPlayingItem.Type.ToString(),
                        Name = ShownName(s.NowPlayingItem, spoilerGuards),
                        s.NowPlayingItem.SeriesName,
                        s.NowPlayingItem.RunTimeTicks,
                        s.NowPlayingItem.ProductionYear,
                        ParentIndexNumber = s.NowPlayingItem.ParentIndexNumber,
                        IndexNumber = s.NowPlayingItem.IndexNumber,
                        ImageTags = s.NowPlayingItem.ImageTags != null
                            ? s.NowPlayingItem.ImageTags.ToDictionary(kv => kv.Key.ToString(), kv => spoilerGuards?.PictureVersion(s.NowPlayingItem.Id, kv.Value) ?? kv.Value)
                            : null,
                        SeriesId = s.NowPlayingItem.SeriesId?.ToString("N"),
                        SeriesPrimaryImageTag = s.NowPlayingItem.SeriesPrimaryImageTag,
                        // Materialized here (not during serialization) so a failure
                    // surfaces to the caller's try/catch.
                    MediaStreams = s.NowPlayingItem.MediaStreams?.Select(ms => new
                        {
                            ms.Type,
                            ms.Codec,
                            ms.BitRate
                        }).ToList()
                    },
                    PlayState = s.PlayState == null ? null : new
                    {
                        s.PlayState.IsPaused,
                        s.PlayState.PositionTicks,
                        s.PlayState.PlayMethod
                    },
                    TranscodingInfo = s.TranscodingInfo == null ? null : new
                    {
                        s.TranscodingInfo.IsVideoDirect,
                        s.TranscodingInfo.VideoCodec,
                        s.TranscodingInfo.AudioCodec,
                        s.TranscodingInfo.Bitrate,
                        s.TranscodingInfo.TranscodeReasons,
                        s.TranscodingInfo.CompletionPercentage,
                        s.TranscodingInfo.Width,
                        s.TranscodingInfo.Height,
                        s.TranscodingInfo.Framerate
                    }
                });

            return sessions.ToList<object>();
        }

        private static string? ShownName(BaseItemDto item, SpoilerSeerrRedactor.GuardedRows? spoilerGuards)
        {
            if (item.Type is Jellyfin.Data.Enums.BaseItemKind.Video or Jellyfin.Data.Enums.BaseItemKind.Trailer) return spoilerGuards?.HiddenPartName(item.Id) ?? item.Name;
            if (spoilerGuards == null || item.Type != Jellyfin.Data.Enums.BaseItemKind.Episode
                || !spoilerGuards.HidesEpisodeTitle(null, null, null, item.Id, null, item.SeriesId))
            {
                return item.Name;
            }

            return item.ParentIndexNumber is { } season && item.IndexNumber is { } number ? $"Season {season}, Episode {number}" : string.Empty;
        }
    }
}
