using System;
using System.Collections.Generic;
using Jellyfin.Data;
using Jellyfin.Plugin.JellyfinEnhanced.Configuration;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Host;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Live;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Settings;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Auth;
using Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Identity;
using Jellyfin.Plugin.JellyfinEnhanced.Transport;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Mvc;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;

namespace Jellyfin.Plugin.JellyfinEnhanced.Infrastructure.Http
{
    /// <summary>
    /// Shared base of the JE controllers. No class-level
    /// authorization, so anonymous routes stay anonymous. The helpers read <c>User</c> or <see cref="IsAdminUser"/> and
    /// must stay controller members; their bodies were moved verbatim from JellyfinEnhancedController.
    /// </summary>
    [LiveStamp]
    [TooLargeBody]
    [RequestSizeLimit(BodyLimits.Default)]
    [AsSent]
    public abstract class JeControllerBase : ControllerBase
    {
        protected readonly Logger _logger;
        protected readonly IUserManager _userManager;
        protected readonly UserConfigurationManager _userConfigurationManager;

        // Users read during this request (ASP.NET creates a controller per
        // request): the admin, access and parental checks and the log names of
        // one request read each user once instead of once per check or per title.
        // Work that runs on after the request reads the user itself.
        protected readonly UserLookupMemo _requestUsers;

        protected JeControllerBase(IUserManager userManager, Logger logger, UserConfigurationManager userConfigurationManager)
        {
            _userManager = userManager;
            _requestUsers = new UserLookupMemo(userManager);
            _logger = logger;
            _userConfigurationManager = userConfigurationManager;
        }

        protected IActionResult? AuthorizeUserConfigAccess(string requestedUserId, out string authorizedUserId)
        {
            authorizedUserId = string.Empty;

            if (string.IsNullOrWhiteSpace(requestedUserId))
            {
                return BadRequest(new { message = "userId is required." });
            }

            if (!Guid.TryParse(requestedUserId, out var parsedUserId) && !Guid.TryParseExact(requestedUserId, "N", out parsedUserId))
            {
                return BadRequest(new { message = "Invalid userId format." });
            }

            var effectiveUserId = UserHelper.GetUserId(User, parsedUserId);
            if (!effectiveUserId.HasValue)
            {
                return Forbid();
            }

            // UserConfigurationManager expects folder names in N format (without dashes).
            authorizedUserId = effectiveUserId.Value.ToString("N");
            _callersOwn = effectiveUserId == UserHelper.GetCurrentUserId(User) ? authorizedUserId : null;
            return null;
        }

        /// <summary>
        /// The caller's ID, once <see cref="AuthorizeUserConfigAccess"/> let them at their own data; null for an administrator at somebody
        /// else's. It allows nothing: a page's stamp speaks of the caller's own data only.
        /// </summary>
        private string? _callersOwn;

        /// <summary>Says that a user has no Seerr account: nothing is wrong, and every page asks again, so once a day is enough.</summary>
        /// <param name="line">The line for the log.</param>
        /// <param name="userId">Whom it is about.</param>
        protected void LogNoSeerrAccount(string line, string userId)
        {
            if (OutageLog.IsNews("Seerr account " + userId, "none", TimeSpan.FromDays(1))) _logger.Warning(line);
            else _logger.Debug(line);
        }

        /// <summary>For a route that names no user and is always about the caller: whose data it is, in the same way.</summary>
        /// <param name="caller">The caller, as the request's own claims say it.</param>
        /// <returns>The caller's ID as the user files are named.</returns>
        protected string CallersOwn(Guid caller) => _callersOwn = caller.ToString("N");

        /// <summary>
        /// Before a document is read that the page saves whole (docs/rewrite/live.md): the answer says how current it is as of now. What
        /// somebody saves after that is then news to the page, whose next save is refused (<see cref="RefuseOlder"/>).
        /// </summary>
        /// <param name="userId">Whose document it is, as authorized.</param>
        protected void SayStampBeforeRead(string userId)
        {
            if (userId == _callersOwn) Response.Headers[LiveState.Header] = LiveState.Current.For(userId);
        }

        /// <summary>
        /// Under the file's lock, before such a document is saved: the page says which stamp it was made from.
        /// </summary>
        /// <param name="userId">Whose document it is, as authorized.</param>
        /// <returns>
        /// The 409 answer when it would take back what another tab or device saved since, else null. A page from before an update
        /// and an app say nothing, and save as they always did.
        /// </returns>
        protected ObjectResult? RefuseOlder(string userId)
            => userId == _callersOwn && Request.Headers[LiveState.Header].ToString() is { Length: > 0 } madeFrom && !LiveState.Current.IsStillAsOf(userId, madeFrom)
                ? Conflict(new { success = false, message = "This changed in another tab or on the server. Read it again, then save." })
                : null;

        protected IActionResult? AuthorizeUserAccess(Guid requestedUserId, out JUser user)
        {
            user = null!;
            var effectiveUserId = UserHelper.GetUserId(User, requestedUserId);
            if (!effectiveUserId.HasValue)
            {
                return Forbid();
            }

            var resolvedUser = _requestUsers.Get(effectiveUserId.Value);
            if (resolvedUser is null)
            {
                return NotFound();
            }

            user = resolvedUser;
            return null;
        }

        // Jellyfin gives every request one of two roles, from the `IsAdministrator` permission of the
        // user it has just loaded for it. The user is looked up here only when it is neither, so that a
        // renamed role in a future Jellyfin can't silently downgrade JE's admin gates: a lookup reads
        // 300 rows, which was most of what a page's start cost a user who is no administrator.
        protected bool IsAdminUser()
        {
            if (User.IsInRole("Administrator")) return true;
            if (User.IsInRole("User")) return false;
            try
            {
                var jfUserId = UserHelper.GetCurrentUserId(User);
                if (!jfUserId.HasValue) return false;
                var u = _requestUsers.Get(jfUserId.Value);
                return u != null && u.HasPermission(Jellyfin.Database.Implementations.Enums.PermissionKind.IsAdministrator);
            }
            catch { return false; }
        }

        protected RevisionedSettingsResponse LoadRevisionedSettings(string userId)
            => new Shared.Settings.SettingsDocumentService(_userConfigurationManager).Read(userId, SettingsDefaults.Create, IsAdminUser());

        protected ReviewVisibilityContext CreateReviewVisibilityContext(string endpoint, string target)
        {
            var config = JellyfinEnhanced.Instance?.Configuration;

            // Resolve the current viewer's "N"-format user id so we can
            // always show their OWN review back to them, even when the
            // viewer themselves is hidden/disabled in Jellyfin and the
            // hide filters would otherwise drop their author record.
            // Without this, a hidden non-admin user posting a review would
            // immediately lose visibility of their own content (issue 546).
            var viewerUserIdN = UserHelper.GetCurrentUserId(User)?.ToString("N");
            if (string.IsNullOrEmpty(viewerUserIdN))
            {
                // Anomalous: [Authorize] passed but the Jellyfin-UserId
                // claim is missing or unparseable. The self-review bypass
                // below will silently no-op, so warn here to give a
                // diagnostic trail if a hidden user reports the symptom
                // again with no obvious cause.
                _logger.Warning($"[Reviews] {endpoint}: could not resolve viewer user id from claims on {target}; self-review bypass disabled.");
            }

            return new ReviewVisibilityContext
            {
                ViewerIsAdmin = IsAdminUser(),
                ViewerUserIdN = viewerUserIdN,
                HideHiddenAuthors = config?.HideReviewsFromHiddenUsers ?? true,
                HideDisabledAuthors = config?.HideReviewsFromDisabledUsers ?? true,
            };
        }

        protected IActionResult ParentalBlockedResult()
        {
            return StatusCode(403, new
            {
                error = true,
                code = "parental_block",
                message = "This title is above your parental rating limit."
            });
        }

        /// <summary>
        /// Decides whether <paramref name="review"/> is visible to the viewer
        /// described by <paramref name="ctx"/> and resolves its author
        /// (null when the id is unparseable or the user no longer exists).
        /// May throw on a corrupt record or a failing user lookup — callers
        /// isolate each review so one bad record cannot fail the request.
        /// </summary>
        /// <summary>
        /// The Jellyfin user behind a review author id (null when the user no
        /// longer exists), through <see cref="Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews.ReviewAuthorCache"/>, which the
        /// user update/delete events invalidate.
        /// </summary>
        protected Jellyfin.Database.Implementations.Entities.User? ResolveReviewAuthor(Guid userGuid)
            => Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews.ReviewAuthorCache.Resolve(userGuid, _userManager.GetUserById);

        protected bool IsReviewVisibleToViewer(
            UserReview review,
            ReviewVisibilityContext ctx,
            string itemLabel,
            out Jellyfin.Database.Implementations.Entities.User? jellyfinUser)
        {
            // Rules live in ReviewVisibility (shared with native poster tags'
            // review chip); authors are resolved at most once per request.
            var visible = ReviewVisibility.IsVisible(
                review,
                ctx.ViewerIsAdmin,
                ctx.ViewerUserIdN,
                ctx.HideHiddenAuthors,
                ctx.HideDisabledAuthors,
                userGuid =>
                {
                    if (!ctx.Authors.TryGetValue(userGuid, out var author))
                    {
                        author = ResolveReviewAuthor(userGuid);
                        ctx.Authors[userGuid] = author;
                    }
                    return author;
                },
                out jellyfinUser,
                out var hiddenAsOrphan);
            if (hiddenAsOrphan && OrphanedReviewAuthors.FirstReport(review.UserId))
            {
                _logger.Warning($"[Reviews] Hiding the reviews of unknown userId={review.UserId} from non-admin viewers (first seen on {itemLabel}).");
            }
            return visible;
        }

        /// <summary>
        /// Every stored review, or null when the store could not be read (the reason is in the log). Null is not "no
        /// reviews": answer it with an error, or leave the reviews out of an answer that is about something else.
        /// </summary>
        protected AllReviewsStore? ReadReviews()
        {
            try
            {
                return _userConfigurationManager.GetAllReviews();
            }
            catch (Exception)
            {
                return null; // logged where it was read
            }
        }

        /// <summary>
        /// One pass over the review store: the rating sum and count per
        /// "mediaType:tmdbKey" over the reviews visible to the viewer described
        /// by <paramref name="ctx"/>, for the keys <paramref name="wanted"/>
        /// accepts. Only keys with at least one counted rating are yielded.
        /// Shared by <see cref="GetReviewRatings"/> and the tag-cache payload so
        /// a poster chip shows the same average whichever way it was resolved.
        /// Of the keys <paramref name="ownOnly"/> accepts only what the viewer gave
        /// counts: those about something in the library they cannot open, which then
        /// read like something that is not here. None would tell that it is.
        /// </summary>
        protected IEnumerable<(string Key, double Sum, int Count)> AggregateVisibleReviewRatings(AllReviewsStore store, ReviewVisibilityContext ctx, Func<string, bool> wanted, Func<string, bool>? ownOnly = null)
        {
            var totals = new Dictionary<string, (double Sum, int Count)>(StringComparer.Ordinal);

            foreach (var kvp in store.Reviews)
            {
                // Store keys are "{userIdN}:{mediaType}:{tmdbKey}". A requested
                // key K matches exactly when the store key ends with ":" + K —
                // the same suffix test GetItemReviews applies — so probe the
                // tail after every ':' (a key holds at most a handful).
                var storeKey = kvp.Key;
                for (var i = storeKey.IndexOf(':'); i >= 0; i = storeKey.IndexOf(':', i + 1))
                {
                    var itemKey = storeKey.Substring(i + 1);
                    // A store key's item part always starts with its media type, so
                    // only a "movie:"/"tv:" tail can be an item key; the shorter tails
                    // ("1399:s1", "s1") are never one.
                    if (!itemKey.StartsWith("movie:", StringComparison.Ordinal) && !itemKey.StartsWith("tv:", StringComparison.Ordinal)) continue;
                    if (!wanted(itemKey)) continue;

                    // Same per-review isolation as GetItemReviews: a corrupt
                    // record or failing author lookup skips only this review.
                    var review = kvp.Value;
                    if (review == null)
                    {
                        _logger.Warning($"[Reviews] Skipping review key={storeKey}: empty record.");
                        continue;
                    }

                    try
                    {
                        if (ownOnly?.Invoke(itemKey) == true && !string.Equals(review.UserId, ctx.ViewerUserIdN, StringComparison.OrdinalIgnoreCase)) continue;
                        if (!IsReviewVisibleToViewer(review, ctx, itemKey, out _)) continue;

                        // Mirror the client's historical `filter(r => r.rating)`: only
                        // a non-zero rating counts (NaN is excluded too).
                        var rating = review.Rating ?? 0;
                        if (double.IsNaN(rating) || Math.Abs(rating) <= 0) continue;

                        var acc = totals.TryGetValue(itemKey, out var existing) ? existing : (0d, 0);
                        totals[itemKey] = (acc.Item1 + rating, acc.Item2 + 1);
                    }
                    catch (Exception ex) when (ex is not OutOfMemoryException)
                    {
                        // Same per-review isolation as GetItemReviews: one unusable record
                        // (e.g. an author id the user manager rejects) skips only itself
                        // instead of failing every chip in the batch.
                        _logger.Warning($"[Reviews] Skipping review key={storeKey} due to filter error: {ex.Message}");
                    }
                }
            }

            foreach (var kvp in totals)
            {
                yield return (kvp.Key, kvp.Value.Sum, kvp.Value.Count);
            }
        }
    }
}
