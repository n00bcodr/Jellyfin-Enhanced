using System;
using System.Globalization;
using System.Threading;
using System.Threading.Tasks;
using Jellyfin.Plugin.JellyfinEnhanced.Shared.Library;

namespace Jellyfin.Plugin.JellyfinEnhanced.Shared.Parental
{
    // One title at a time: request POSTs, the TMDB passthrough, and lists whose titles do not come from Seerr.
    public sealed partial class SeerrParentalFilter
    {
        /// <summary>What the caller's limit says about one title. Only <see cref="Permitted"/> may be shown.</summary>
        internal enum TitleCheck
        {
            /// <summary>Within the limit, or the caller has none.</summary>
            Permitted,

            /// <summary>Checked, and above the limit.</summary>
            Blocked,

            /// <summary>The title has no id, or its rating or tags could not be read (in time).</summary>
            Unchecked,
        }

        /// <summary>
        /// Whether a single title is blocked for the caller (request POSTs, TMDB
        /// passthrough). False for unrestricted users without any lookup.
        /// </summary>
        /// <param name="mediaType">"movie" or "tv" (anything else is not rating-gated).</param>
        /// <param name="tmdbId">The TMDB id of the title.</param>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="requestAborted">Stops the lookup when the caller has gone away.</param>
        /// <param name="userLookup">The caller's per-request user lookup (see <see cref="TryGetRestrictedPolicy"/>); null reads from the user manager.</param>
        /// <returns>True when the title must be refused to this user.</returns>
        public async Task<bool> IsBlockedAsync(string? mediaType, int tmdbId, string? jellyfinUserId, CancellationToken requestAborted = default, Func<Guid, JUser?>? userLookup = null)
        {
            var type = NormalizeMediaType(mediaType);
            if (type == null || tmdbId <= 0 || !TryGetRestrictedPolicy(jellyfinUserId, out var policy, userLookup))
            {
                return false;
            }

            return await CheckTitleAsync(type, tmdbId, policy, requestAborted).ConfigureAwait(false) != TitleCheck.Permitted;
        }

        /// <summary>
        /// As <see cref="IsBlockedAsync"/>, for what others say about a title (reviews, scores, awards, content warnings, where
        /// it streams): one the caller can open in their own library is theirs to read about, whatever it is rated elsewhere.
        /// Of a person nothing is told whose page in JE the limit closes. Jellyfin opens the page of every person to everybody,
        /// so that says nothing.
        /// </summary>
        /// <param name="mediaType">"movie", "tv" or "person" (anything else is not gated).</param>
        /// <param name="tmdbId">The TMDB id of the title or the person.</param>
        /// <param name="jellyfinUserId">The calling Jellyfin user.</param>
        /// <param name="library">The library, asked only for a caller with a limit.</param>
        /// <param name="requestAborted">Stops the lookup when the caller has gone away.</param>
        /// <param name="userLookup">The caller's per-request user lookup.</param>
        /// <returns>True when the caller must be told nothing about the title.</returns>
        internal async Task<bool> IsAboutBlockedAsync(string mediaType, string tmdbId, string? jellyfinUserId, LibraryItemLookup library, Func<Guid, JUser?> userLookup, CancellationToken requestAborted)
        {
            var isPerson = mediaType == "person";
            if ((isPerson ? mediaType : NormalizeMediaType(mediaType)) is not { } type || !TryGetRestrictedPolicy(jellyfinUserId, out var policy, userLookup)) return false;
            if (!int.TryParse(tmdbId, NumberStyles.None, CultureInfo.InvariantCulture, out var id)) return true;
            if (isPerson) return await IsPersonBlockedAsync(id, requestAborted).ConfigureAwait(false);
            if (Guid.TryParse(jellyfinUserId, out var userId) && userLookup(userId) is { } user && library.FindLibraryItemByTmdb(user, type, tmdbId) != null) return false;
            return await IsTitleBlockedAsync(type, id, policy, requestAborted).ConfigureAwait(false);
        }

        /// <summary>
        /// As <see cref="IsBlockedAsync"/>, but telling a title above the limit from one that could not be checked. A
        /// title without an id (Sonarr sends 0 for one it does not know) or of an unknown kind is unchecked, not permitted.
        /// </summary>
        /// <param name="mediaType">"movie" or "tv".</param>
        /// <param name="tmdbId">The TMDB id of the title.</param>
        /// <param name="policy">The caller's limit (<see cref="TryGetRestrictedPolicy"/>).</param>
        /// <param name="requestAborted">Stops waiting for the lookup.</param>
        internal async Task<TitleCheck> CheckTitleAsync(string? mediaType, int tmdbId, Policy policy, CancellationToken requestAborted)
        {
            var type = NormalizeMediaType(mediaType);
            if (type == null || tmdbId <= 0) return TitleCheck.Unchecked;

            try
            {
                using var cts = CancellationTokenSource.CreateLinkedTokenSource(requestAborted);
                cts.CancelAfter(OverallBudget);
                var resolved = await GetSignatureAsync(type, tmdbId, Region(), policy.HasTagRules, cts.Token).ConfigureAwait(false);
                if (IsAllowed(resolved, type, policy)) return TitleCheck.Permitted;
                if (resolved?.Adult == true) return TitleCheck.Blocked;
                var tagsMissing = policy.HasTagRules && (resolved?.Keywords == null || resolved.Genres == null);
                return resolved == null || tagsMissing ? TitleCheck.Unchecked : TitleCheck.Blocked;
            }
            catch (Exception ex)
            {
                _logger.Warning($"[SeerrParentalFilter] Parental filter lookup failed for {type}/{tmdbId}: {ex.Message}");
                return TitleCheck.Unchecked;
            }
        }

        // As ApplyAsync decides about the person's page: TMDB's adult mark closes it, and so does no answer about the person.
        // Nobody rates a person, so there is no country to rate them in.
        private async Task<bool> IsPersonBlockedAsync(int tmdbId, CancellationToken requestAborted)
            => await GetSignatureAsync("person", tmdbId, string.Empty, needTags: false, requestAborted).ConfigureAwait(false) is not { } person || person.Adult == true;

        private async Task<bool> IsTitleBlockedAsync(string mediaType, int tmdbId, Policy policy, CancellationToken requestAborted = default)
            => await CheckTitleAsync(mediaType, tmdbId, policy, requestAborted).ConfigureAwait(false) != TitleCheck.Permitted;
    }
}
