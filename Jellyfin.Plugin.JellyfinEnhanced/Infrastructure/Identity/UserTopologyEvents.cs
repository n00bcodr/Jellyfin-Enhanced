using System.Threading.Tasks;
using Jellyfin.Data.Events.Users;
using MediaBrowser.Controller.Events;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.HiddenContent;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Seerr;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity
{
    // Invalidate the identity caches the moment the user set changes, so the
    // single-user shortcut and the marker→user map never serve a stale view
    // of WHO EXISTS. Without this, both caches ride short TTLs alone:
    //   • a just-created second user could briefly be attributed to the old
    //     lone user by the single-user shortcut (accidental misattribution —
    //     the one thing the identity design must never do), and
    //   • a just-created user's freshly stamped marker could go unresolved
    //     for up to the map-rebuild throttle and fall back to the IP ladder.
    // Event-driven invalidation closes both windows exactly (user churn is
    // rare; the TTLs remain as belt-and-braces for anything the events miss).
    public sealed class UserCreatedIdentityInvalidator : IEventConsumer<UserCreatedEventArgs>
    {
        private readonly RequestIdentityService _identity;
        private readonly SpoilerIdentityService _markers;

        public UserCreatedIdentityInvalidator(RequestIdentityService identity, SpoilerIdentityService markers)
        {
            _identity = identity;
            _markers = markers;
        }

        public Task OnEvent(UserCreatedEventArgs eventArgs)
        {
            _identity.InvalidateUserTopology();
            _markers.InvalidateMap();
            return Task.CompletedTask;
        }
    }

    public sealed class UserDeletedIdentityInvalidator : IEventConsumer<UserDeletedEventArgs>
    {
        private readonly RequestIdentityService _identity;
        private readonly SpoilerIdentityService _markers;

        public UserDeletedIdentityInvalidator(RequestIdentityService identity, SpoilerIdentityService markers)
        {
            _identity = identity;
            _markers = markers;
        }

        public Task OnEvent(UserDeletedEventArgs eventArgs)
        {
            _identity.InvalidateUserTopology();
            _markers.InvalidateMap();

            // What is kept for each account goes with it, or it would stay for as long as the server runs.
            var id = eventArgs.Argument.Id;
            HiddenContentResponseFilter.ForgetUser(id);
            SpoilerUserResolver.ForgetUser(id);
            LiveState.Current.ForgetUser(id);
            SeerrCaches.ForgetUser(id);
            return Task.CompletedTask;
        }
    }

    // UserIdentityCache keeps users that exist across requests
    // (identity only: Spoiler Guard's image filter hands them to GetUserData).
    // Deleting a user drops them all, so from the next image request on the user
    // table is read again and a deleted user is treated as missing. Jellyfin
    // publishes this right after the deletion commits; the marker map and IP
    // sessions that name the viewer are cleared by the same event.
    public sealed class UserIdentityCacheInvalidator : IEventConsumer<UserDeletedEventArgs>
    {
        private readonly UserIdentityCache _identities;

        public UserIdentityCacheInvalidator(UserIdentityCache identities)
        {
            _identities = identities;
        }

        public Task OnEvent(UserDeletedEventArgs eventArgs)
        {
            _identities.Invalidate();
            return Task.CompletedTask;
        }
    }
}
