using System.Threading.Tasks;
using Jellyfin.Data.Events.Users;
using Jellyfin.Plugin.JellyfinEnhanced.Services;
using MediaBrowser.Controller.Events;

namespace Jellyfin.Plugin.JellyfinEnhanced.EventHandlers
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
            return Task.CompletedTask;
        }
    }

    // Tag-cache responses are filtered by a per-user access set cached for up
    // to a minute; a policy change (libraries, parental limits, tags) must
    // apply to the very next request, because clients keep their copy and the
    // response's filterRevision is derived from that same set.
    public sealed class TagCacheAccessInvalidator : IEventConsumer<UserUpdatedEventArgs>, IEventConsumer<UserDeletedEventArgs>
    {
        private readonly TagCacheService _tagCache;

        public TagCacheAccessInvalidator(TagCacheService tagCache)
        {
            _tagCache = tagCache;
        }

        public Task OnEvent(UserUpdatedEventArgs eventArgs)
        {
            _tagCache.InvalidateUserAccess();
            return Task.CompletedTask;
        }

        public Task OnEvent(UserDeletedEventArgs eventArgs)
        {
            _tagCache.InvalidateUserAccess();
            return Task.CompletedTask;
        }
    }

    // UserIdentityCache keeps users that exist across requests on Jellyfin 12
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

    // Review visibility depends on the author's hidden/disabled flags and on
    // the author still existing, and ReviewAuthorCache keeps resolved authors
    // across requests: drop them the moment any user is updated (policy,
    // rename), locked out (failed logins disable the account) or deleted, so
    // the change applies to the next request.
    public sealed class ReviewAuthorCacheInvalidator : IEventConsumer<UserUpdatedEventArgs>, IEventConsumer<UserDeletedEventArgs>, IEventConsumer<UserLockedOutEventArgs>
    {
        public Task OnEvent(UserUpdatedEventArgs eventArgs)
        {
            ReviewAuthorCache.Invalidate();
            return Task.CompletedTask;
        }

        public Task OnEvent(UserDeletedEventArgs eventArgs)
        {
            ReviewAuthorCache.Invalidate();
            return Task.CompletedTask;
        }

        public Task OnEvent(UserLockedOutEventArgs eventArgs)
        {
            ReviewAuthorCache.Invalidate();
            return Task.CompletedTask;
        }
    }
}
