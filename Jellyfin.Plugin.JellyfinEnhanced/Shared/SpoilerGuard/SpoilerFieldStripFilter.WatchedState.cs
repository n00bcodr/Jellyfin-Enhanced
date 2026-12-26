using System;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using MediaBrowser.Model.Dto;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard
{
    // Server-side watched checks, for items whose DTO carries no user data. Each takes the viewer
    // from the invocation's UserLookupMemo, of whom they use nothing but the id.
    public sealed partial class SpoilerFieldStripFilter
    {
        // A user or an item that is gone counts as unwatched too: hiding one that does not exist harms nobody.
        private bool ResolvePlayedServerSide(UserLookupMemo users, Guid userId, Guid itemId, MediaBrowser.Controller.Entities.BaseItem? known = null)
            => _resolver.KnownWatched("field strip", itemId, () =>
                users.Get(userId) is { } user
                && (known ?? _libraryManager.GetItemById(itemId)) is { } item
                && _resolver.HasPlayed(_userDataManager, user, item));

        // How far the user has seen the film an item is, for what the strip shows of its chapters: all of it once
        // watched, else up to the resume point. Null, nothing, for anything but a film. A response without user data
        // (enableUserData=false) is looked up, so a half-watched film still shows the chapters already seen.
        private long? WatchedThroughTicks(BaseItemDto item, Guid userId, UserLookupMemo users)
        {
            if (item.Type != Jellyfin.Data.Enums.BaseItemKind.Movie) return null;
            if (item.UserData is not { } seen) return ResolveWatchedThroughTicksServerSide(users, userId, item.Id);
            if (seen.Played) return long.MaxValue;
            return seen.PlaybackPositionTicks > 0 ? seen.PlaybackPositionTicks : null;
        }

        // Server-side fallback for the watched-through tick used by
        // progressive movie chapter strip. Returns long.MaxValue when the
        // movie is fully Played (so all chapters show); the raw
        // PlaybackPositionTicks otherwise; or null if neither could be
        // resolved (caller treats null as fail-CLOSED → strip all). Used
        // when the DTO's UserData is missing (enableUserData=false on
        // lite clients).
        private long? ResolveWatchedThroughTicksServerSide(UserLookupMemo users, Guid userId, Guid itemId)
        {
            try
            {
                var jUser = users.Get(userId);
                if (jUser == null) return null;
                var item = _libraryManager.GetItemById(itemId);
                if (item == null) return null;
                var ud = _userDataManager.GetUserData(jUser, item);
                if (ud == null) return null;
                if (ud.Played) return long.MaxValue;
                if (ud.PlaybackPositionTicks > 0) return ud.PlaybackPositionTicks;
                return null;
            }
            catch (Exception ex)
            {
                _resolver.WarnRateLimited(
                    "fieldstrip-resolvethroughticks:" + ex.GetType().FullName,
                    $"Spoiler Guard field strip: ResolveWatchedThroughTicksServerSide failed for item {itemId}: {ex.Message}");
                return null;
            }
        }
    }
}
