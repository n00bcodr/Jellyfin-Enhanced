using Jellyfin.Database.Implementations;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Persistence;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.Activity
{
    [Route("JellyfinEnhanced")]
    [ApiController]
    public class JeActivityController : JeControllerBase
    {
        private readonly ILibraryManager _libraryManager;
        private readonly IItemRepository _itemRepository;
        private readonly Shared.SpoilerGuard.SpoilerSeerrRedactor _spoilerSeerrRedactor;
        private readonly IDbContextFactory<JellyfinDbContext> _databases;

        public JeActivityController(
            Logger logger,
            IUserManager userManager,
            ILibraryManager libraryManager,
            UserConfigurationManager userConfigurationManager,
            IItemRepository itemRepository,
            Shared.SpoilerGuard.SpoilerSeerrRedactor spoilerSeerrRedactor,
            IDbContextFactory<JellyfinDbContext> databases)
            : base(userManager, logger, userConfigurationManager)
        {
            _libraryManager = libraryManager;
            _itemRepository = itemRepository;
            _spoilerSeerrRedactor = spoilerSeerrRedactor;
            _databases = databases;
        }

        // ─── Activity Feed (recently watched / favorited / reviewed) ─────────────

        [HttpGet("activity")]
        [Authorize]
        [ResponseCache(NoStore = true, Location = ResponseCacheLocation.None)]
        [Produces("application/json")]
        public IActionResult GetActivityFeed([FromQuery] int limit = 50, CancellationToken cancellationToken = default)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;
            if (config?.ActivityFeedEnabled != true) return NotFound();

            var viewerUserId = UserHelper.GetCurrentUserId(User);
            if (!viewerUserId.HasValue || viewerUserId.Value == Guid.Empty) return Forbid();
            var viewer = _requestUsers.Get(viewerUserId.Value);
            if (viewer == null) return Forbid();

            cancellationToken.ThrowIfCancellationRequested();
            var activity = Enumerable.Empty<ActivityEntry>();
            if (config.ActivityFeedShowWatched || config.ActivityFeedShowFavorited)
            {
                try
                {
                    activity = _userConfigurationManager.GetAllActivity(throwOnCorruption: true).Entries.Values;
                }
                catch (Exception)
                {
                    return ActivityUnreadable(); // already logged with its reason
                }
            }

            cancellationToken.ThrowIfCancellationRequested();
            var reviews = Enumerable.Empty<UserReview>();
            if (config.ActivityFeedShowReviewed && config.ShowUserReviews)
            {
                if (ReadReviews() is not { } store) return ActivityUnreadable();
                reviews = store.Reviews.Values;
            }

            var builder = new Services.ActivityFeedBuilder(_libraryManager, _databases, _itemRepository, _logger);
            var guards = _spoilerSeerrRedactor.LoadRows(viewerUserId.Value.ToString(), HttpContext, _requestUsers);
            var items = builder.Build(activity, reviews, viewer, IsAdminUser(), config, limit, cancellationToken, guards);
            return Ok(new { items });
        }

        // An empty or shorter feed would say that nothing happened.
        private ObjectResult ActivityUnreadable() => StatusCode(500, new { error = "The activity could not be read. Check the server log." });
    }
}
