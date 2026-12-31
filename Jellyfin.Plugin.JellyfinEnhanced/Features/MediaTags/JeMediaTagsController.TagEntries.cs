using System.Security.Cryptography;
using System.Text.Json;
using Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags.Services;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.MediaTags;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Reviews;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.SpoilerGuard;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.JellyfinEnhanced.Features.MediaTags
{
    public partial class JeMediaTagsController
    {
        /// <summary>
        /// Most ids one <c>GET tag-cache/{userId}?ids=</c> may name: with 32 characters each, the address stays well
        /// under the 8 KB that Kestrel and common reverse proxies accept.
        /// </summary>
        internal const int MaxTagEntries = 100;

        /// <summary>
        /// The tag entries of the posters a page shows, from memory: those in the index that the user may see, projected and
        /// stripped exactly as the whole list is. An id left out is not indexed or not visible to the user (the client asks
        /// <c>tag-data</c>, which enforces access itself).
        /// <c>stripRevision</c> is the user's Spoiler Guard strip (<see cref="SpoilerTagDataStripper.TagStripRevision"/>), under
        /// which the client keeps the entries. <c>confirm</c> names the entries whose strip can change without it (their
        /// played state, or a film entering a guarded collection), and those still from before the item's last change, which
        /// is normally applied first (<see cref="TagCacheService.ApplyWaitingChangesAsync"/>): the client asks for them again
        /// soon and never draws them from an earlier answer.
        /// <c>ready</c> is false while the index is not loaded (the first seconds after a server start) or still lacks what
        /// changed while it was idle: the answer then says nothing about the items, and what the client already shows stands.
        /// </summary>
        /// <param name="user">The authorized user.</param>
        /// <param name="ids">Comma-separated item ids, at most <see cref="MaxTagEntries"/>.</param>
        /// <param name="knownReviews">The <c>reviewRevision</c> of the review averages the client holds; they are not sent again while it stands.</param>
        /// <param name="viewer">Whose reviews count in the averages.</param>
        private async Task<IActionResult> TagEntries(JUser user, string ids, string? knownReviews, Func<ReviewVisibilityContext> viewer)
        {
            var asked = ids.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            if (asked.Length > MaxTagEntries) return BadRequest(new { error = $"Maximum {MaxTagEntries} ids per request" });

            var itemIds = asked.Select(id => Guid.TryParse(id, out var parsed) ? parsed : Guid.Empty).Where(id => id != Guid.Empty).ToHashSet();
            var behind = await _tagCacheService.ApplyWaitingChangesAsync(itemIds, HttpContext?.RequestAborted ?? CancellationToken.None).ConfigureAwait(false);
            var items = _tagCacheService.GetEntriesForUser(user, itemIds.Select(id => id.ToString("N")), out var ready);
            // The resolved user's guard, not the route value's: an empty route id is the caller.
            var config = JellyfinEnhanced.Instance?.Configuration;
            var policy = SpoilerTagDataStripper.IsConfigured(config)
                ? SpoilerTagDataStripper.CreatePolicy(config, LoadSpoilerStateForTagStrip(user.Id))
                : null;
            var confirm = new List<string>();
            if (policy != null)
            {
                _spoilerTagDataStripper.StripTagCache(policy, user, items, confirm);
                if (policy.State.Collections.Count > 0) confirm.AddRange(items.Where(item => item.Value.Type == "Movie").Select(item => item.Key).Except(confirm).ToList());
            }

            confirm.AddRange(behind.Select(id => id.ToString("N")).Where(items.ContainsKey).Except(confirm).ToList());

            // Answers of one user under one guard state: nothing may hand them out again.
            Response.Headers["Cache-Control"] = "private, no-store";
            var ratings = VisibleReviewRatings(user, viewer, behind.Count > 0);
            var reviewRevision = ratings == null ? null : Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(ratings)), 0, 12);
            return new JsonResult(
                new
                {
                    items,
                    ready,
                    stripRevision = SpoilerTagDataStripper.TagStripRevision(policy),
                    confirm,
                    reviewRevision,
                    reviewRatings = reviewRevision == knownReviews ? null : ratings,
                },
                TagCacheLeanJsonOptions());
        }

        /// <summary>
        /// The averages the poster review chips show, by "mediaType:tmdbKey": every item in the user's own libraries with a
        /// rated review visible to THIS viewer (same reviews, same visibility rule and same rating filter as
        /// <c>reviews/ratings</c>), so a key that is absent has none. Administrators, who also moderate the reviews, get
        /// them all. Null when the chips are switched off, which tells the client to skip them, or when the reviews
        /// cannot be read or the user's titles are not known yet: the client then asks <c>reviews/ratings</c> about the
        /// posters it shows.
        /// </summary>
        /// <param name="user">The viewer.</param>
        /// <param name="viewer">Whose reviews count.</param>
        /// <param name="behind">A title on the page has a change that is not taken in yet (a large scan): it may have just
        /// come into the library, and a list without it would say that it has no review.</param>
        private Dictionary<string, object>? VisibleReviewRatings(JUser user, Func<ReviewVisibilityContext> viewer, bool behind = false)
        {
            if (JellyfinEnhanced.Instance?.Configuration is not { ShowUserReviews: true, ShowUserRatingOnPosters: true } || ReadReviews() is not { } reviews) return null;
            var context = viewer();
            var averages = AggregateVisibleReviewRatings(reviews, context, _ => true).ToList();
            if (!context.ViewerIsAdmin)
            {
                if (behind || _tagCacheService.VisibleReviewedTitles(user, averages.Select(review => review.Key)) is not { } titles) return null;
                // (Counted again, not put behind the others: the order would tell which ones are closed.)
                if (titles.Closed.Count > 0) averages = AggregateVisibleReviewRatings(reviews, context, _ => true, titles.Closed.Contains).ToList();
                averages.RemoveAll(review => !titles.Visible.Contains(review.Key) && !titles.Closed.Contains(review.Key));
            }

            return averages.ToDictionary(review => review.Key, review => (object)new { average = review.Sum / review.Count, count = review.Count }, StringComparer.Ordinal);
        }
    }
}
